import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  updateDoc
} from "firebase/firestore";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useDialog } from "../../components/app/common/useDialog";
import { Panel } from "../../components/ui/Panel";
import { useAuth } from "../../contexts/AuthContext";
import { formatBillingType, formatMembershipStatus } from "../../lib/display";
import { db } from "../../lib/firebase";
import {
  applyBillingSettingsToFee,
  compareFeePriority,
  DEFAULT_ACADEMY_BILLING_SETTINGS,
  type AcademyBillingSettings,
  type FeeCategory,
  type FeePaymentMode,
  type FeeStatus,
  diffDays,
  getDaysOverdue,
  getFeeBalance,
  getTodayIso,
  matchesFeeView,
  normalizeAcademyBillingSettings,
  normalizePaidAmount,
  resolveFeeStatus,
  resolvePaymentMode
} from "../../lib/fees";

interface AssignedDiscipline {
  disciplineId: string;
  name: string;
  billingType: FeeCategory;
  paymentMode?: FeePaymentMode;
  allowPartial?: boolean;
  price: number;
}

interface DisciplineCatalogItem extends AssignedDiscipline {
  id: string;
  active: boolean;
}

interface StudentOption {
  id: string;
  fullName: string;
  contactPhone?: string;
  status: "active" | "inactive";
  disciplines?: AssignedDiscipline[];
}

interface Fee {
  id: string;
  studentId: string;
  concept: string;
  category: FeeCategory;
  disciplineId?: string;
  disciplineName?: string;
  period?: string;
  observation?: string;
  amount: number;
  paidAmount: number;
  balance: number;
  paymentMode: FeePaymentMode;
  partialAllowed: boolean;
  dueDate: string;
  status: FeeStatus;
}

interface FeeFormState {
  paidAmount: string;
  paymentState: "none" | "partial" | "full";
}

const emptyForm: FeeFormState = {
  paidAmount: "",
  paymentState: "none"
};

function getCurrentPeriod() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function getDefaultDueDateForDay(period: string, dueDay: number) {
  const [year, month] = period.split("-");
  return `${year}-${month}-${String(dueDay).padStart(2, "0")}`;
}

function formatPeriodLabel(period?: string) {
  if (!period) return "-";
  const [year, month] = period.split("-");
  return year && month ? `${month}/${year}` : period;
}

function buildMonthlyConcept(disciplineName: string, period: string) {
  return `Cuota mensual ${formatPeriodLabel(period)} - ${disciplineName}`;
}

function buildSingleChargeConcept(category: FeeCategory, disciplineName: string) {
  return `${formatBillingType(category)} - ${disciplineName}`;
}

function normalizeSearchValue(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function sortFees(fees: Fee[], students: StudentOption[]) {
  const studentNames = new Map(students.map((student) => [student.id, student.fullName]));

  return [...fees].sort((a, b) => {
    const priority = compareFeePriority(a, b);
    if (priority !== 0) return priority;
    const aName = studentNames.get(a.studentId) ?? a.studentId;
    const bName = studentNames.get(b.studentId) ?? b.studentId;
    return aName.localeCompare(bName, "es", { sensitivity: "base" });
  });
}

function sanitizePhone(phone: string) {
  return phone.replace(/\D/g, "");
}

function buildWhatsAppLink(studentName: string, phone: string, concept: string, balance: number) {
  const normalizedPhone = sanitizePhone(phone);
  if (!normalizedPhone || balance <= 0) return null;

  const message = `Hola ${studentName}, te escribimos desde el centro para recordarte que aun queda un saldo pendiente de $${balance} en ${concept}.`;
  return `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(message)}`;
}

function normalizeFee(data: Omit<Fee, "id" | "paidAmount" | "balance" | "paymentMode" | "partialAllowed" | "status"> & {
  paidAmount?: number;
  paymentMode?: string;
  partialAllowed?: boolean;
  status?: string;
}): Omit<Fee, "id"> {
  const amount = Number(data.amount || 0);
  const paidAmount = normalizePaidAmount(amount, data.paidAmount ?? (data.status === "paid" ? amount : 0));
  const paymentMode = resolvePaymentMode(data.paymentMode, data.category);
  const partialAllowed = Boolean(data.partialAllowed ?? false);

  return {
    ...data,
    amount,
    paidAmount,
    balance: getFeeBalance(amount, paidAmount),
    paymentMode,
    partialAllowed,
    status: resolveFeeStatus({
      amount,
      paidAmount,
      dueDate: data.dueDate
    })
  };
}

function mergeAssignedDisciplines(
  assigned: AssignedDiscipline[] | undefined,
  catalog: Map<string, DisciplineCatalogItem>
) {
  return (assigned ?? []).map((discipline) => {
    const latest = catalog.get(discipline.disciplineId);
    if (!latest) {
      return {
        ...discipline,
        paymentMode: resolvePaymentMode(discipline.paymentMode, discipline.billingType),
        allowPartial: Boolean(discipline.allowPartial)
      };
    }

    return {
      disciplineId: discipline.disciplineId,
      name: latest.name,
      billingType: latest.billingType,
      paymentMode: latest.paymentMode ?? resolvePaymentMode(undefined, latest.billingType),
      allowPartial: Boolean(latest.allowPartial),
      price: latest.price
    };
  });
}

export function FeesPage() {
  const { membership, canWriteAcademyData, isPreviewMode } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedView = searchParams.get("view");
  const view = requestedView === "all" || requestedView === "paid" || requestedView === "overdue" ? requestedView : "pending";
  const selectedStudentId = searchParams.get("student");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [fees, setFees] = useState<Fee[]>([]);
  const [students, setStudents] = useState<StudentOption[]>([]);
  const [editingFee, setEditingFee] = useState<Fee | null>(null);
  const [form, setForm] = useState<FeeFormState>(emptyForm);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [billingSettings, setBillingSettings] = useState<AcademyBillingSettings>(DEFAULT_ACADEMY_BILLING_SETTINGS);
  const [searchTerm, setSearchTerm] = useState("");
  const academyPath = membership ? `academies/${membership.academyId}` : null;

  async function syncAssignedFees(studentsList: StudentOption[], disciplinesList: DisciplineCatalogItem[], feesList: Fee[]) {
    if (!academyPath || isPreviewMode || !canWriteAcademyData) return;

    const currentPeriod = getCurrentPeriod();
    const monthlyByKey = new Map<string, Fee>(
      feesList
        .filter((fee) => fee.paymentMode === "monthly" && fee.period === currentPeriod)
        .map((fee) => [`${fee.studentId}-${fee.disciplineId ?? "none"}-${currentPeriod}`, fee] as const)
    );
    const singleChargeByKey = new Map<string, Fee[]>();

    for (const fee of feesList.filter((item) => item.paymentMode === "one_time")) {
      const key = `${fee.studentId}-${fee.disciplineId ?? "none"}`;
      singleChargeByKey.set(key, [...(singleChargeByKey.get(key) ?? []), fee]);
    }

    const disciplineCatalog = new Map(disciplinesList.map((discipline) => [discipline.id, discipline]));

    for (const student of studentsList.filter((item) => item.status === "active")) {
      const assignedDisciplines = mergeAssignedDisciplines(student.disciplines, disciplineCatalog);

      for (const discipline of assignedDisciplines) {
        const paymentMode = resolvePaymentMode(discipline.paymentMode, discipline.billingType);
        const partialAllowed = Boolean(discipline.allowPartial);

        if (paymentMode === "monthly") {
          const key = `${student.id}-${discipline.disciplineId}-${currentPeriod}`;
          const existing = monthlyByKey.get(key);
          const nextConcept = buildMonthlyConcept(discipline.name, currentPeriod);
          const nextDueDate = existing?.dueDate ?? getDefaultDueDateForDay(currentPeriod, billingSettings.defaultDueDay);

          if (!existing) {
            await addDoc(collection(db, `${academyPath}/fees`), {
              studentId: student.id,
              disciplineId: discipline.disciplineId,
              disciplineName: discipline.name,
              category: discipline.billingType,
              paymentMode,
              partialAllowed,
              period: currentPeriod,
              observation: discipline.name,
              concept: nextConcept,
              amount: discipline.price,
              paidAmount: 0,
              dueDate: nextDueDate,
              status: "pending",
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp()
            });
            continue;
          }

          const shouldRefresh =
            existing.amount !== discipline.price ||
            existing.disciplineName !== discipline.name ||
            existing.partialAllowed !== partialAllowed ||
            existing.paymentMode !== paymentMode ||
            existing.category !== discipline.billingType ||
            existing.concept !== nextConcept;

          if (shouldRefresh && existing.status !== "paid") {
            await updateDoc(doc(db, `${academyPath}/fees`, existing.id), {
              disciplineName: discipline.name,
              observation: discipline.name,
              category: discipline.billingType,
              paymentMode,
              partialAllowed,
              concept: nextConcept,
              amount: discipline.price,
              status: resolveFeeStatus({
                amount: discipline.price,
                paidAmount: existing.paidAmount,
                dueDate: existing.dueDate
              }),
              updatedAt: serverTimestamp()
            });
          }

          continue;
        }

        const key = `${student.id}-${discipline.disciplineId}`;
        const existingSingleCharge = (singleChargeByKey.get(key) ?? []).find((fee) => fee.period == null);
        const nextConcept = buildSingleChargeConcept(discipline.billingType, discipline.name);

        if (!existingSingleCharge) {
          await addDoc(collection(db, `${academyPath}/fees`), {
            studentId: student.id,
            disciplineId: discipline.disciplineId,
            disciplineName: discipline.name,
            category: discipline.billingType,
            paymentMode,
            partialAllowed,
            observation: discipline.name,
            concept: nextConcept,
            amount: discipline.price,
            paidAmount: 0,
            dueDate: getTodayIso(),
            status: "pending",
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
          continue;
        }

        const shouldRefresh =
          existingSingleCharge.amount !== discipline.price ||
          existingSingleCharge.disciplineName !== discipline.name ||
          existingSingleCharge.partialAllowed !== partialAllowed ||
          existingSingleCharge.paymentMode !== paymentMode ||
          existingSingleCharge.category !== discipline.billingType ||
          existingSingleCharge.concept !== nextConcept;

        if (shouldRefresh && existingSingleCharge.status !== "paid") {
          await updateDoc(doc(db, `${academyPath}/fees`, existingSingleCharge.id), {
            disciplineName: discipline.name,
            observation: discipline.name,
            category: discipline.billingType,
            paymentMode,
            partialAllowed,
            concept: nextConcept,
            amount: discipline.price,
            status: resolveFeeStatus({
              amount: discipline.price,
              paidAmount: existingSingleCharge.paidAmount,
              dueDate: existingSingleCharge.dueDate
            }),
            updatedAt: serverTimestamp()
          });
        }
      }
    }
  }

  async function loadData() {
    if (isPreviewMode) {
      const previewStudents: StudentOption[] = [
        {
          id: "student-1",
          fullName: "Ana Perez",
          contactPhone: "5491111111111",
          status: "active",
          disciplines: [
            {
              disciplineId: "disc-1",
              name: "Freestyle",
              billingType: "monthly_fee",
              paymentMode: "monthly",
              allowPartial: false,
              price: 20000
            }
          ]
        },
        {
          id: "student-2",
          fullName: "Bruno Diaz",
          contactPhone: "5492222222222",
          status: "active",
          disciplines: [
            {
              disciplineId: "disc-2",
              name: "Indumentaria oficial",
              billingType: "uniform",
              paymentMode: "one_time",
              allowPartial: true,
              price: 18000
            }
          ]
        }
      ];

      const previewFees: Fee[] = sortFees(
        [
          {
            id: "fee-1",
            studentId: "student-1",
            concept: "Cuota mensual 03/2026 - Freestyle",
            category: "monthly_fee",
            disciplineId: "disc-1",
            disciplineName: "Freestyle",
            period: "2026-03",
            observation: "Freestyle",
            amount: 20000,
            paidAmount: 20000,
            balance: 0,
            paymentMode: "monthly",
            partialAllowed: false,
            dueDate: "2026-03-10",
            status: "paid"
          },
          {
            id: "fee-2",
            studentId: "student-2",
            concept: "Indumentaria - Indumentaria oficial",
            category: "uniform",
            disciplineId: "disc-2",
            disciplineName: "Indumentaria oficial",
            observation: "Indumentaria oficial",
            amount: 18000,
            paidAmount: 6000,
            balance: 12000,
            paymentMode: "one_time",
            partialAllowed: true,
            dueDate: "2026-03-08",
            status: "overdue"
          }
        ],
        previewStudents
      );

      setStudents(previewStudents);
      setFees(previewFees);
      setBillingSettings({
        defaultDueDay: 10,
        lateFeeEnabled: true,
        lateFeeStartsAfterDays: 3,
        lateFeeType: "fixed",
        lateFeeValue: 2500
      });
      return;
    }

    if (!academyPath) return;
    const [academySnap, studentsSnap, disciplinesSnap, feesSnap] = await Promise.all([
      getDoc(doc(db, "academies", membership!.academyId)),
      getDocs(query(collection(db, `${academyPath}/students`), orderBy("fullName", "asc"))),
      getDocs(query(collection(db, `${academyPath}/disciplines`), orderBy("name", "asc"))),
      getDocs(query(collection(db, `${academyPath}/fees`), orderBy("dueDate", "asc")))
    ]);
    const nextBillingSettings = normalizeAcademyBillingSettings(academySnap.exists() ? academySnap.data().billingSettings : undefined);
    setBillingSettings(nextBillingSettings);

    const loadedDisciplines: DisciplineCatalogItem[] = disciplinesSnap.docs.map((docSnap) => ({
      id: docSnap.id,
      disciplineId: docSnap.id,
      name: String(docSnap.data().name ?? ""),
      billingType: (docSnap.data().billingType as FeeCategory | undefined) ?? "other",
      paymentMode: resolvePaymentMode(docSnap.data().paymentMode as string | undefined, docSnap.data().billingType as FeeCategory | undefined),
      allowPartial: Boolean(docSnap.data().allowPartial ?? false),
      price: Number(docSnap.data().price ?? 0),
      active: Boolean(docSnap.data().active ?? true)
    }));

    const disciplineCatalog = new Map(loadedDisciplines.map((discipline) => [discipline.id, discipline]));
    const loadedStudents: StudentOption[] = studentsSnap.docs.map((docSnap) => ({
      id: docSnap.id,
      fullName: String(docSnap.data().fullName ?? "Alumno"),
      contactPhone: String(docSnap.data().contactPhone ?? docSnap.data().phone ?? ""),
      status: (docSnap.data().status as StudentOption["status"]) ?? "active",
      disciplines: mergeAssignedDisciplines(
        (docSnap.data().disciplines as AssignedDiscipline[] | undefined) ?? [],
        disciplineCatalog
      )
    }));

    const loadedFeesBase: Fee[] = feesSnap.docs.map((docSnap) => ({
      id: docSnap.id,
      ...normalizeFee(docSnap.data() as Omit<Fee, "id">)
    }));

    await syncAssignedFees(loadedStudents, loadedDisciplines, loadedFeesBase);

    const refreshedFeesSnap = await getDocs(query(collection(db, `${academyPath}/fees`), orderBy("dueDate", "asc")));
    const refreshedFees = refreshedFeesSnap.docs.map((docSnap) => {
      const normalizedFee = normalizeFee(docSnap.data() as Omit<Fee, "id">);
      return {
        id: docSnap.id,
        ...applyBillingSettingsToFee(normalizedFee, nextBillingSettings)
      };
    });

    setStudents(loadedStudents);
    setFees(sortFees(refreshedFees, loadedStudents));
  }

  useEffect(() => {
    setLoading(true);
    setLoadError(false);
    void loadData().catch(() => setLoadError(true)).finally(() => setLoading(false));
  }, [academyPath, isPreviewMode]);

  useDialog(isModalOpen, "fee-modal-title", closeModal);

  const stats = useMemo(() => {
    return {
      total: fees.length,
      partial: fees.filter((fee) => fee.status === "partial").length,
      overdue: fees.filter((fee) => fee.balance > 0 && diffDays(fee.dueDate) < 0).length,
      upcoming: fees.filter((fee) => fee.balance > 0 && diffDays(fee.dueDate) >= 0 && diffDays(fee.dueDate) <= 15).length,
      pendingBalance: fees.reduce((sum, fee) => sum + fee.balance, 0)
    };
  }, [fees]);

  const trackingRows = useMemo(() => {
    const normalizedSearch = normalizeSearchValue(searchTerm);

    return fees
      .map((fee) => {
        const student = students.find((item) => item.id === fee.studentId);
        const daysLeft = diffDays(fee.dueDate);
        const daysOverdue = getDaysOverdue(fee.dueDate);
        return {
          ...fee,
          studentName: student?.fullName ?? fee.studentId,
          daysLeft,
          daysOverdue,
          whatsappUrl: buildWhatsAppLink(
            student?.fullName ?? fee.studentId,
            student?.contactPhone ?? "",
            fee.disciplineName ?? fee.concept,
            fee.balance
          )
        };
      })
      .filter((fee) => matchesFeeView(fee, view))
      .filter((fee) => !selectedStudentId || fee.studentId === selectedStudentId)
      .filter((fee) => !normalizedSearch || normalizeSearchValue(fee.studentName).includes(normalizedSearch));
  }, [fees, searchTerm, students, view, selectedStudentId]);

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWriteAcademyData || !academyPath || !editingFee || isPreviewMode || saving) return;

    const nextAmount = editingFee.amount;
    if (form.paymentState === "partial" && (!Number.isFinite(Number(form.paidAmount)) || Number(form.paidAmount) <= 0 || Number(form.paidAmount) > nextAmount)) {
      setFormError("Ingresá el total pagado hasta ahora: debe ser mayor a cero y no superar el total de la cuota.");
      return;
    }
    const nextPaidAmount =
      form.paymentState === "full"
        ? nextAmount
        : form.paymentState === "partial"
          ? normalizePaidAmount(nextAmount, Number(form.paidAmount || 0))
          : 0;

    if (form.paymentState === "partial" && !editingFee.partialAllowed) {
      setFormError("Esta cuota no permite pagos parciales. Marca pago total o no pago.");
      return;
    }

    if (form.paymentState === "partial" && nextPaidAmount <= 0) {
      setFormError("Ingresa un monto parcial mayor a 0.");
      return;
    }

    if (!editingFee.partialAllowed && nextPaidAmount > 0 && nextPaidAmount < nextAmount) {
      setFormError("Esta cuota no permite entregas parciales. Registra 0 o el total completo.");
      return;
    }

    const nextStatus = resolveFeeStatus({
      amount: nextAmount,
      paidAmount: nextPaidAmount,
      dueDate: editingFee.dueDate
    });

    setSaving(true);
    setFormError(null);
    try {
      await updateDoc(doc(db, `${academyPath}/fees`, editingFee.id), {
        paidAmount: nextPaidAmount,
        status: nextStatus,
        updatedAt: serverTimestamp()
      });
      setSaving(false);
      closeModal();
      setNotice("Pago actualizado. El saldo de la cuota se recalculó automáticamente.");
      try { await loadData(); } catch { setLoadError(true); }
    } catch {
      setFormError("No pudimos guardar el pago. Revisá tu conexión y volvé a intentar.");
    } finally {
      setSaving(false);
    }
  }

  function openEditModal(fee: Fee) {
    setNotice(null);
    setEditingFee(fee);
    setForm({
      paidAmount: fee.paidAmount > 0 && fee.paidAmount < fee.amount ? String(fee.paidAmount) : "",
      paymentState: fee.paidAmount >= fee.amount ? "full" : fee.paidAmount > 0 ? "partial" : "none"
    });
    setFormError(null);
    setIsModalOpen(true);
  }

  function closeModal() {
    if (saving) return;
    setEditingFee(null);
    setForm(emptyForm);
    setFormError(null);
    setIsModalOpen(false);
  }

  const hasFees = fees.length > 0;
  const hasStudents = students.length > 0;
  const hasAssignedDisciplines = students.some((student) => (student.disciplines?.length ?? 0) > 0);

  return (
    <>
      <Panel title="Cuotas y cobros" description="Buscá al alumno, elegí su cuota y tocá Registrar pago.">
        {notice ? <p role="status" className="mb-4 rounded-brand border border-secondary/30 bg-secondary/10 p-3 text-sm text-secondary">{notice}</p> : null}
        {loading ? <p role="status" className="mb-4 text-sm text-muted">Cargando cuotas…</p> : null}
        {loadError ? <div role="alert" className="mb-4 rounded-brand border border-danger/40 p-3 text-sm"><p>No pudimos actualizar las cuotas. Los datos pueden estar incompletos.</p><button className="mt-2 min-h-11 text-primary underline" onClick={() => window.location.reload()}>Volver a intentar</button></div> : null}
        <div className="mb-4 rounded-brand border border-primary/30 bg-primary/10 p-4 text-sm">
          <p className="font-semibold text-text">Las cuotas se generan al entrar acá, según las actividades de cada alumno.</p>
          <p className="mt-1 text-muted">
            Para agregar un cobro, asignale una actividad al alumno desde <Link to="/app/students" className="text-primary underline">Alumnos</Link>. Registrar un pago deja constancia del dinero recibido; no realiza un débito ni una transferencia.
          </p>
        </div>

        <div className="mb-4 rounded-brand border border-primary/30 bg-primary/10 p-3 shadow-[0_0_0_1px_rgba(0,209,255,0.08)]">
          <label htmlFor="fee-search" className="mb-2 block text-sm font-medium text-primary">Buscar por nombre del alumno</label>
          <input
            type="search"
            id="fee-search"
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            placeholder="Buscar cuota por nombre y apellido"
            className="w-full rounded-brand border border-primary/40 bg-surface px-3 py-2 text-sm text-text outline-none placeholder:text-slate-400 focus:border-primary focus:ring-2 focus:ring-primary/20"
          />
        </div>

        <div role="group" aria-label="Filtrar cuotas" className="mb-4 flex flex-wrap gap-2">
          {([['pending', 'Por cobrar'], ['overdue', 'Vencidas'], ['paid', 'Pagadas'], ['all', 'Todas']] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={view === value} onClick={() => setSearchParams((previous) => { const next = new URLSearchParams(previous); next.set("view", value); return next; })} className={`min-h-11 rounded-brand border px-4 py-2 text-sm ${view === value ? "border-primary bg-primary/15 text-primary" : "border-slate-600 text-muted hover:text-text"}`}>{label}</button>
          ))}
        </div>
        {selectedStudentId ? <p className="mb-4 text-sm text-muted">Mostrando cuotas de {students.find((student) => student.id === selectedStudentId)?.fullName ?? "un alumno"}. <button className="min-h-11 text-primary underline" onClick={() => setSearchParams((previous) => { const next = new URLSearchParams(previous); next.delete("student"); return next; })}>Ver todos los alumnos</button></p> : null}

        {loading || loadError ? null : hasFees ? (
          <>
            <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
              <Summary label="Vencidas" value={stats.overdue} color="text-danger" />
              <Summary label="Por vencer" value={stats.upcoming} color="text-warning" />
              <Summary label="Parciales" value={stats.partial} color="text-primary" />
              <Summary label="Saldo pendiente" value={`$${stats.pendingBalance}`} color="text-danger" />
            </div>

            <div className="mb-3 flex flex-wrap gap-3 text-xs text-muted">
              <span role="status">Cuotas que coinciden: {trackingRows.length}</span>
              <span>Total de cuotas: {stats.total}</span>
              <span>Orden: mas dias de mora primero</span>
            </div>

            <div className="space-y-3 xl:hidden">
          {trackingRows.map((fee) => (
            <article key={fee.id} className="rounded-brand border border-slate-800 bg-bg p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-text">{fee.studentName}</p>
                  <p className="break-words text-sm text-muted">{fee.disciplineName ?? fee.observation ?? fee.concept}</p>
                </div>
                <PriorityBadge balance={fee.balance} daysLeft={fee.daysLeft} daysOverdue={fee.daysOverdue} />
              </div>

              <div className="mt-3 grid gap-2 text-sm text-muted">
                <MobileInfo
                  label="Modalidad"
                  value={
                    fee.paymentMode === "monthly"
                      ? "Mensual"
                      : fee.partialAllowed
                        ? "Entrega parcial"
                        : "Cargo unico"
                  }
                />
                <MobileInfo label="Periodo" value={fee.period ? formatPeriodLabel(fee.period) : fee.concept} />
                <MobileInfo label="Vencimiento" value={fee.dueDate} />
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2">
                <Summary label="Total" value={`$${fee.amount}`} color="text-primary" />
                <Summary label="Pagado" value={`$${fee.paidAmount}`} color="text-secondary" />
                <Summary label="Saldo" value={`$${fee.balance}`} color="text-warning" />
              </div>

              <div className="mt-4 flex flex-col gap-2">
                <div>
                  <p className="mb-1 text-[11px] uppercase tracking-wide text-muted">Estado</p>
                  <StatusBadge status={fee.status} />
                </div>
                {fee.whatsappUrl ? (
                  <a
                    href={fee.whatsappUrl}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Enviar WhatsApp a ${fee.studentName}`}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-brand bg-secondary/15 px-3 py-2 text-sm font-medium text-secondary transition hover:bg-secondary/25"
                  >
                    <WhatsAppIcon />
                    Avisar por WhatsApp
                  </a>
                ) : (
                  <p className="text-sm text-muted">Sin aviso disponible</p>
                )}
                <button
                  type="button"
                  onClick={() => openEditModal(fee)}
                  disabled={!canWriteAcademyData || isPreviewMode}
                  className="w-full rounded-brand bg-primary/15 px-3 py-2 text-xs font-semibold text-primary transition hover:bg-primary hover:text-bg disabled:opacity-40"
                >
                  {fee.balance === 0 ? "Revisar pago" : "Registrar pago"}
                </button>
              </div>
            </article>
          ))}
          {trackingRows.length === 0 && (
            <p className="text-sm text-muted">
              {searchTerm.trim()
                ? "No se encontraron cuotas para ese nombre o apellido."
                : "No hay cuotas en este filtro. Probá con Todas para ver el historial completo."}
            </p>
          )}
            </div>
            <div className="hidden xl:block">
              <table className="min-w-full table-fixed text-xs 2xl:text-sm">
                <thead className="text-left text-muted">
                  <tr>
                    <th className="w-[10%] px-2 py-2">Prioridad</th>
                    <th className="w-[12%] px-2 py-2">Alumno</th>
                    <th className="w-[20%] px-2 py-2">Concepto</th>
                    <th className="w-[9%] px-2 py-2">Modalidad</th>
                    <th className="w-[8%] px-2 py-2">Total</th>
                    <th className="w-[8%] px-2 py-2">Pagado</th>
                    <th className="w-[8%] px-2 py-2">Saldo</th>
                    <th className="w-[9%] px-2 py-2">Vencimiento</th>
                    <th className="w-[7%] px-2 py-2">Estado</th>
                    <th className="w-[4%] px-2 py-2 text-center">WhatsApp</th>
                    <th className="w-[5%] px-2 py-2 text-right">Accion</th>
                  </tr>
                </thead>
                <tbody>
                  {trackingRows.map((fee) => {
                    return (
                      <tr key={fee.id} className="border-t border-slate-800">
                        <td className="px-2 py-3 align-top">
                          <PriorityBadge balance={fee.balance} daysLeft={fee.daysLeft} daysOverdue={fee.daysOverdue} />
                        </td>
                        <td className="px-2 py-3 align-top text-muted">{fee.studentName}</td>
                        <td className="px-2 py-3 align-top">
                          <p className="font-medium text-text">{fee.disciplineName ?? fee.observation ?? fee.concept}</p>
                          <p className="text-xs text-muted">
                            {fee.period ? `Periodo ${formatPeriodLabel(fee.period)}` : fee.concept}
                          </p>
                        </td>
                        <td className="px-2 py-3 align-top text-muted">
                          {fee.paymentMode === "monthly"
                            ? "Mensual"
                            : fee.partialAllowed
                              ? "Entrega parcial"
                              : "Cargo unico"}
                        </td>
                        <td className="px-2 py-3 align-top font-semibold text-primary">${fee.amount}</td>
                        <td className="px-2 py-3 align-top text-secondary">${fee.paidAmount}</td>
                        <td className="px-2 py-3 align-top font-semibold text-warning">${fee.balance}</td>
                        <td className="px-2 py-3 align-top text-muted">{fee.dueDate}</td>
                        <td className="px-2 py-3 align-top">
                          <StatusBadge status={fee.status} />
                        </td>
                        <td className="px-2 py-3 align-top text-center">
                          {fee.whatsappUrl ? (
                            <a
                              href={fee.whatsappUrl}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={`Enviar WhatsApp a ${fee.studentName}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-secondary/15 text-secondary transition hover:bg-secondary/25"
                            >
                              <WhatsAppIcon />
                            </a>
                          ) : (
                            <span className="text-xs text-muted">Sin aviso</span>
                          )}
                        </td>
                        <td className="px-2 py-3 align-top text-right">
                          <button
                            type="button"
                            onClick={() => openEditModal(fee)}
                            disabled={!canWriteAcademyData || isPreviewMode}
                            className="rounded-brand bg-primary/15 px-2 py-1 text-[11px] font-semibold text-primary transition hover:bg-primary hover:text-bg disabled:opacity-40"
                          >
                            {fee.balance === 0 ? "Revisar pago" : "Registrar pago"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {trackingRows.length === 0 && (
                    <tr>
                      <td className="px-3 py-3 text-muted" colSpan={11}>
                        {searchTerm.trim()
                          ? "No se encontraron cuotas para ese nombre o apellido."
                          : "No hay cuotas en este filtro. Probá con Todas para ver el historial completo."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <EmptyState
            title="Todavia no hay cuotas generadas"
            description={
              !hasStudents
                ? "Entrá a Alumnos, agregá uno y elegí una actividad con precio. Después volvé acá para ver su cuota."
                : !hasAssignedDisciplines
                  ? "Asignale una actividad con precio a un alumno activo desde Alumnos y volvé acá."
                  : "Revisá que el alumno esté activo y tenga una actividad con precio."
            }
          />
        )}
      </Panel>

      {isModalOpen && editingFee && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="fee-modal-title"
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-brand border border-slate-700/80 bg-surface p-4 shadow-soft"
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 id="fee-modal-title" className="font-display text-lg text-text">
                  Registrar pago
                </h2>
                <p className="mt-1 text-xs text-muted">
                  {students.find((student) => student.id === editingFee.studentId)?.fullName} · {editingFee.disciplineName ?? editingFee.concept}
                </p>
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="rounded-brand border border-slate-600 px-2 py-1 text-xs text-muted hover:border-primary hover:text-primary"
              >
                Cerrar
              </button>
            </div>

            <form onSubmit={(event) => void handleSave(event)} className="grid gap-3 text-sm">
              <div className="grid gap-3 rounded-brand border border-slate-700 bg-bg p-3 md:grid-cols-3">
                <Info label="Total cuota" value={`$${editingFee.amount}`} />
                <Info label="Ya abonado" value={`$${editingFee.paidAmount}`} />
                <Info label="Saldo actual" value={`$${editingFee.balance}`} />
              </div>

              <div className="grid gap-2 rounded-brand border border-slate-700 bg-bg p-3">
                <p className="text-xs uppercase tracking-wide text-muted">Estado del pago</p>
                <label className="flex items-center gap-2 text-text">
                  <input
                    type="radio"
                    name="paymentState"
                    checked={form.paymentState === "none"}
                    onChange={() => setForm((prev) => ({ ...prev, paymentState: "none", paidAmount: "" }))}
                  />
                  Sin pagos registrados
                </label>
                <label className={`flex items-center gap-2 ${editingFee.partialAllowed ? "text-text" : "text-muted"}`}>
                  <input
                    type="radio"
                    name="paymentState"
                    checked={form.paymentState === "partial"}
                    disabled={!editingFee.partialAllowed}
                    onChange={() =>
                      setForm((prev) => ({
                        ...prev,
                        paymentState: "partial",
                        paidAmount: prev.paidAmount || String(editingFee.paidAmount > 0 ? editingFee.paidAmount : "")
                      }))
                    }
                  />
                  Pago parcial
                </label>
                <label className="flex items-center gap-2 text-text">
                  <input
                    type="radio"
                    name="paymentState"
                    checked={form.paymentState === "full"}
                    onChange={() => setForm((prev) => ({ ...prev, paymentState: "full", paidAmount: String(editingFee.amount) }))}
                  />
                  Pago total
                </label>
              </div>

              {form.paymentState === "partial" && (
                <Field
                  label="Total pagado hasta ahora ($)"
                  type="number"
                  value={form.paidAmount}
                  onChange={(value) => setForm((prev) => ({ ...prev, paidAmount: value }))}
                />
              )}

              <p className="text-xs text-muted">
                {editingFee.partialAllowed
                  ? "Si eliges pago parcial, ingresa el monto acumulado abonado para esta cuota."
                  : "Esta cuota solo admite no pago o pago total."}
              </p>

              {formError && <p className="text-xs text-danger">{formError}</p>}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={closeModal}
                  className="rounded-brand border border-slate-600 px-3 py-2 text-muted"
                >
                  Cancelar
                </button>
                <button
                  disabled={!canWriteAcademyData || isPreviewMode || saving}
                  className="rounded-brand bg-primary px-3 py-2 font-semibold text-bg disabled:opacity-40"
                >
                  {saving ? "Guardando…" : "Guardar pago"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}

function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="rounded-brand border border-dashed border-slate-700 bg-bg/70 px-5 py-10 text-center">
      <p className="font-display text-lg text-text">{title}</p>
      <p className="mx-auto mt-2 max-w-2xl text-sm text-muted">{description}</p>
    </div>
  );
}

function MobileInfo({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1">
      <p className="text-[11px] uppercase tracking-wide text-muted">{label}</p>
      <p className="break-words text-text">{value}</p>
    </div>
  );
}

function Summary({ label, value, color }: { label: string; value: number | string; color: string }) {
  return (
    <div className="rounded-brand border border-slate-700 bg-bg p-3">
      <p className="text-xs uppercase text-muted">{label}</p>
      <p className={`mt-1 font-display text-xl ${color}`}>{value}</p>
    </div>
  );
}

function StatusBadge({ status }: { status: FeeStatus }) {
  return (
    <span
      className={`rounded-brand px-2 py-1 text-xs font-semibold ${
        status === "paid"
          ? "bg-secondary/15 text-secondary"
          : status === "partial"
            ? "bg-primary/15 text-primary"
            : status === "overdue"
              ? "bg-danger/15 text-danger"
              : "bg-warning/15 text-warning"
      }`}
    >
      {formatMembershipStatus(status)}
    </span>
  );
}

function PriorityBadge({ balance, daysLeft, daysOverdue }: { balance: number; daysLeft: number; daysOverdue: number }) {
  if (balance === 0) return <span className="rounded-brand bg-secondary/15 px-2 py-1 text-xs font-semibold text-secondary">Sin deuda</span>;
  if (daysOverdue > 0) {
    return <span className="rounded-brand bg-danger/15 px-2 py-1 text-xs font-semibold text-danger">{daysOverdue} dia{daysOverdue === 1 ? "" : "s"} de mora</span>;
  }
  if (daysLeft === 0) {
    return <span className="rounded-brand bg-danger/15 px-2 py-1 text-xs font-semibold text-danger">Vence hoy</span>;
  }
  if (daysLeft <= 3) {
    return <span className="rounded-brand bg-warning/15 px-2 py-1 text-xs font-semibold text-warning">{daysLeft} dias</span>;
  }
  return <span className="rounded-brand bg-primary/15 px-2 py-1 text-xs font-semibold text-primary">{daysLeft} dias</span>;
}

function WhatsAppIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 fill-current" aria-hidden="true">
      <path d="M19.05 4.94A9.9 9.9 0 0 0 12.03 2C6.56 2 2.1 6.46 2.1 11.93c0 1.75.46 3.47 1.34 4.98L2 22l5.24-1.37a9.92 9.92 0 0 0 4.78 1.22h.01c5.47 0 9.93-4.46 9.93-9.93a9.86 9.86 0 0 0-2.91-6.98Zm-7.02 15.23h-.01a8.3 8.3 0 0 1-4.22-1.15l-.3-.18-3.11.82.83-3.03-.2-.31a8.23 8.23 0 0 1-1.27-4.39c0-4.56 3.71-8.27 8.28-8.27 2.2 0 4.27.85 5.83 2.42a8.2 8.2 0 0 1 2.42 5.84c0 4.56-3.71 8.25-8.25 8.25Zm4.54-6.19c-.25-.13-1.47-.72-1.7-.8-.23-.09-.39-.13-.56.12-.16.25-.64.79-.78.95-.14.17-.29.19-.54.06-.25-.12-1.04-.38-1.98-1.22-.73-.65-1.22-1.46-1.36-1.71-.14-.25-.01-.38.11-.51.11-.11.25-.29.37-.43.12-.15.16-.25.25-.42.08-.17.04-.31-.02-.43-.06-.13-.56-1.35-.77-1.84-.2-.49-.4-.42-.56-.42h-.48c-.17 0-.43.06-.65.31-.23.25-.87.85-.87 2.07 0 1.22.9 2.39 1.02 2.56.12.17 1.76 2.68 4.25 3.76.59.26 1.06.42 1.42.54.6.19 1.14.16 1.57.1.48-.07 1.47-.6 1.68-1.17.21-.58.21-1.07.15-1.17-.06-.1-.22-.16-.46-.29Z" />
    </svg>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs uppercase text-muted">{label}</p>
      <p className="mt-1 font-semibold text-text">{value}</p>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  required = true
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  required?: boolean;
}) {
  return (
    <label className="grid gap-1">
      {label}
      <input
        type={type}
        min="0"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="rounded-brand border border-slate-600 bg-bg px-3 py-2 outline-none focus:border-primary"
        required={required}
      />
    </label>
  );
}
