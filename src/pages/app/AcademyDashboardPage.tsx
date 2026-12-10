import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Panel } from "../../components/ui/Panel";
import { QuickStartGuide } from "../../components/app/QuickStartGuide";
import { useGettingStarted } from "../../components/app/common/useGettingStarted";
import { useAuth } from "../../contexts/AuthContext";
import { db } from "../../lib/firebase";
import {
  applyBillingSettingsToFee,
  compareFeePriority,
  DEFAULT_ACADEMY_BILLING_SETTINGS,
  diffDays,
  getDaysOverdue,
  getFeeBalance,
  normalizeAcademyBillingSettings,
  normalizePaidAmount,
  resolveFeeStatus,
  type FeeStatus
} from "../../lib/fees";

interface Student {
  id: string;
  fullName: string;
  status: "active" | "inactive";
}

interface Fee {
  id: string;
  studentId: string;
  amount: number;
  paidAmount: number;
  balance: number;
  dueDate: string;
  status: FeeStatus;
  disciplineName?: string;
  concept?: string;
}

function normalizeFee(data: Omit<Fee, "id" | "paidAmount" | "balance" | "status"> & { paidAmount?: number; status?: string }) {
  const amount = Number(data.amount || 0);
  const paidAmount = normalizePaidAmount(amount, data.paidAmount ?? (data.status === "paid" ? amount : 0));
  return {
    ...data,
    amount,
    paidAmount,
    balance: getFeeBalance(amount, paidAmount),
    status: resolveFeeStatus({
      amount,
      paidAmount,
      dueDate: data.dueDate
    })
  };
}

export function AcademyDashboardPage() {
  const { membership, isPreviewMode, canWriteAcademyData } = useAuth();
  const { enabled: showGettingStarted, setEnabled: setShowGettingStarted } = useGettingStarted();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [activityCount, setActivityCount] = useState(0);
  const [students, setStudents] = useState<Student[]>([]);
  const [fees, setFees] = useState<Fee[]>([]);

  useEffect(() => {
    async function load() {
      if (isPreviewMode) {
        setActivityCount(2);
        setStudents([
          { id: "student-1", fullName: "Ana Perez", status: "active" },
          { id: "student-2", fullName: "Bruno Diaz", status: "active" },
          { id: "student-3", fullName: "Carla Ruiz", status: "inactive" }
        ]);
        setFees([
          {
            id: "fee-1",
            ...applyBillingSettingsToFee(normalizeFee({
              studentId: "student-1",
              amount: 20000,
              paidAmount: 10000,
              dueDate: "2026-03-10",
              disciplineName: "Freestyle"
            }), DEFAULT_ACADEMY_BILLING_SETTINGS)
          },
          {
            id: "fee-2",
            ...applyBillingSettingsToFee(normalizeFee({
              studentId: "student-2",
              amount: 18000,
              paidAmount: 0,
              dueDate: "2026-03-04",
              disciplineName: "Breaking"
            }), {
              defaultDueDay: 10,
              lateFeeEnabled: true,
              lateFeeStartsAfterDays: 3,
              lateFeeType: "fixed",
              lateFeeValue: 2500
            })
          },
          {
            id: "fee-3",
            ...applyBillingSettingsToFee(normalizeFee({
              studentId: "student-1",
              amount: 20000,
              paidAmount: 20000,
              dueDate: "2026-03-01",
              disciplineName: "Freestyle"
            }), DEFAULT_ACADEMY_BILLING_SETTINGS)
          }
        ]);
        return;
      }
      if (!membership) return;
      const academyPath = `academies/${membership.academyId}`;
      const [academySnap, studentsSnap, feesSnap, disciplinesSnap] = await Promise.all([
        getDoc(doc(db, "academies", membership.academyId)),
        getDocs(collection(db, `${academyPath}/students`)),
        getDocs(collection(db, `${academyPath}/fees`)),
        getDocs(collection(db, `${academyPath}/disciplines`))
      ]);
      setActivityCount(disciplinesSnap.docs.filter((item) => item.data().active).length);
      const billingSettings = normalizeAcademyBillingSettings(academySnap.exists() ? academySnap.data().billingSettings : undefined);
      setStudents(
        studentsSnap.docs.map((docSnap) => ({
          id: docSnap.id,
          fullName: String(docSnap.data().fullName ?? "Alumno"),
          status: (docSnap.data().status as Student["status"]) ?? "active"
        }))
      );
      setFees(
        feesSnap.docs.map((docSnap) => {
          const normalizedFee = normalizeFee(docSnap.data() as Omit<Fee, "id">);
          return {
            id: docSnap.id,
            ...applyBillingSettingsToFee(normalizedFee, billingSettings)
          };
        })
      );
    }
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    void load().catch(() => {
      if (!cancelled) setLoadError(true);
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [isPreviewMode, membership]);

  const activeStudents = useMemo(() => students.filter((student) => student.status === "active"), [students]);
  const activeStudentIds = useMemo(() => new Set(activeStudents.map((student) => student.id)), [activeStudents]);

  const summary = useMemo(() => {
    const activeFees = fees.filter((fee) => activeStudentIds.has(fee.studentId));
    const totalCollected = activeFees.reduce((sum, fee) => sum + fee.paidAmount, 0);
    const totalPending = activeFees.reduce((sum, fee) => sum + fee.balance, 0);
    const overdueCount = activeFees.filter((fee) => fee.status === "overdue").length;
    const upcomingCount = activeFees.filter((fee) => {
      const daysLeft = diffDays(fee.dueDate);
      return fee.balance > 0 && daysLeft >= 0 && daysLeft <= 15;
    }).length;

    return {
      students: activeStudents.length,
      totalCollected,
      totalPending,
      overdueCount,
      upcomingCount,
      paidCount: activeFees.filter((fee) => fee.balance === 0).length
    };
  }, [fees, activeStudentIds, activeStudents]);

  const priorityFees = useMemo(() => {
    return fees
      .filter((fee) => activeStudentIds.has(fee.studentId))
      .map((fee) => ({
        ...fee,
        studentName: activeStudents.find((student) => student.id === fee.studentId)?.fullName ?? fee.studentId,
        daysLeft: diffDays(fee.dueDate),
        daysOverdue: getDaysOverdue(fee.dueDate)
      }))
      .filter((fee) => fee.balance > 0 && fee.daysLeft <= 15)
      .sort((a, b) => compareFeePriority(a, b) || a.studentName.localeCompare(b.studentName, "es", { sensitivity: "base" }))
      .slice(0, 6);
  }, [fees, activeStudentIds, activeStudents]);

  const dashboardTitle = membership?.academyName ? `Resumen de ${membership.academyName}` : "Resumen del centro";
  const collectionRate =
    summary.totalCollected + summary.totalPending > 0
      ? Math.round((summary.totalCollected / (summary.totalCollected + summary.totalPending)) * 100)
      : 0;

  if (loading) return <p role="status" className="rounded-brand bg-surface p-5 text-muted">Cargando el resumen de tu centro…</p>;
  if (loadError) return <div role="alert" className="rounded-brand border border-danger/40 bg-surface p-5"><p>No pudimos cargar el resumen. Revisá tu conexión y volvé a intentar.</p><button onClick={() => window.location.reload()} className="mt-3 min-h-11 rounded-brand border border-primary px-4 text-primary">Volver a intentar</button></div>;

  return (
    <div className="grid gap-4">
      {showGettingStarted && canWriteAcademyData && (activityCount === 0 || students.length === 0 || !fees.some((fee) => fee.paidAmount > 0)) ? (
        <Panel title="Empezá por acá" description="Dejá tu centro listo para cobrar en tres pasos." action={<button type="button" onClick={() => setShowGettingStarted(false)} className="min-h-11 rounded-brand border border-neutral-600 px-3 py-2 text-sm text-muted hover:text-text">Ocultar guía</button>}>
          <QuickStartGuide completed={[activityCount > 0, students.length > 0, fees.some((fee) => fee.paidAmount > 0)]} />
          <p className="mt-3 text-xs text-muted">Podés volver a habilitarla en <Link to="/app/settings#help" className="text-primary underline">Configuración → Ayuda y primeros pasos</Link>.</p>
        </Panel>
      ) : null}
      <Panel
        title={dashboardTitle}
        description="Consultá lo cobrado y lo que falta cobrar de tus alumnos activos. Los importes incluyen todas las cuotas cargadas."
        action={<Link to="/app/fees?view=pending" className="inline-flex min-h-11 items-center justify-center rounded-brand bg-primary px-4 py-2 text-sm font-semibold text-bg">Ver cuotas por cobrar →</Link>}
      >
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Stat title="Cobrado" value={formatMoney(summary.totalCollected)} color="text-secondary" />
          <Stat title="Saldo pendiente" value={formatMoney(summary.totalPending)} color="text-warning" />
          <Stat title="Alumnos activos" value={summary.students} color="text-primary" />
          <Stat title="Cuotas pagadas" value={summary.paidCount} color="text-text" />
        </div>

        <div className="grid gap-3 lg:grid-cols-3">
          <MiniCard label="Porcentaje cobrado" value={`${collectionRate}%`} tone="ok" />
          <MiniCard label="Vencen en 15 días" value={`${summary.upcomingCount}`} tone={summary.upcomingCount > 0 ? "warning" : "ok"} />
          <MiniCard label="Vencidas" value={`${summary.overdueCount}`} tone={summary.overdueCount > 0 ? "danger" : "ok"} />
        </div>
      </Panel>

      <div className="grid gap-4">
        <Panel title="Necesitan tu atención" description="Cuotas sin terminar de pagar, vencidas o que vencen en los próximos 15 días.">
          {priorityFees.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="text-left text-muted">
                  <tr>
                    <th className="px-3 py-2">Alumno</th>
                    <th className="px-3 py-2">Concepto</th>
                    <th className="px-3 py-2">Pagado</th>
                    <th className="px-3 py-2">Saldo</th>
                    <th className="px-3 py-2">Vencimiento</th>
                    <th className="px-3 py-2">Estado</th>
                    <th className="px-3 py-2">Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {priorityFees.map((fee) => (
                    <tr key={fee.id} className="border-t border-neutral-800">
                      <td className="px-3 py-3">{fee.studentName}</td>
                      <td className="px-3 py-3 text-muted">{fee.disciplineName ?? fee.concept ?? "Cuota"}</td>
                      <td className="px-3 py-3 text-secondary">{formatMoney(fee.paidAmount)}</td>
                      <td className="px-3 py-3 font-semibold text-warning">{formatMoney(fee.balance)}</td>
                      <td className="px-3 py-3 text-muted">{new Date(`${fee.dueDate}T00:00:00`).toLocaleDateString("es-AR")}</td>
                      <td className="px-3 py-3">
                        <StatusBadge status={fee.status} daysLeft={fee.daysLeft} />
                      </td>
                      <td className="px-3 py-3"><Link className="inline-flex min-h-11 items-center font-medium text-primary hover:underline" to={`/app/fees?view=pending&student=${encodeURIComponent(fee.studentId)}`}>Ver cuota →</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted">No hay cuotas pendientes que venzan en los próximos 15 días. Podés ver todas las cuotas en Cuotas y cobros.</p>
          )}
        </Panel>
      </div>
    </div>
  );
}

const moneyFormatter = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });
function formatMoney(value: number) { return moneyFormatter.format(value); }

function Stat({ title, value, color }: { title: string; value: number | string; color: string }) {
  return (
    <div className="rounded-brand border border-neutral-700 bg-bg p-4">
      <p className="text-xs uppercase text-muted">{title}</p>
      <p className={`mt-2 font-display text-3xl ${color}`}>{value}</p>
    </div>
  );
}

function MiniCard({
  label,
  value,
  tone
}: {
  label: string;
  value: string;
  tone: "danger" | "warning" | "ok";
}) {
  const toneClass =
    tone === "danger" ? "text-danger" : tone === "warning" ? "text-warning" : "text-secondary";

  return (
    <div className="rounded-brand border border-neutral-700 bg-bg px-4 py-3">
      <p className="text-xs uppercase text-muted">{label}</p>
      <p className={`mt-1 text-2xl font-semibold ${toneClass}`}>{value}</p>
    </div>
  );
}

function StatusBadge({ status, daysLeft }: { status: FeeStatus; daysLeft: number }) {
  const label =
    status === "paid"
      ? "Pagada"
      : status === "overdue"
        ? `${getDaysOverdueLabel(daysLeft)}`
        : daysLeft <= 0
          ? "Vence hoy"
          : status === "partial"
            ? "Parcial"
            : `${daysLeft} dias`;

  return (
    <span
      className={`rounded-brand px-2 py-1 text-xs ${
        status === "paid"
          ? "bg-secondary/15 text-secondary"
          : status === "overdue"
          ? "bg-danger/15 text-danger"
          : status === "partial"
            ? "bg-primary/15 text-primary"
            : "bg-warning/15 text-warning"
      }`}
    >
      {label}
    </span>
  );
}

function getDaysOverdueLabel(daysLeft: number) {
  const daysOverdue = Math.max(0, -daysLeft);
  return `${daysOverdue} dia${daysOverdue === 1 ? "" : "s"} de mora`;
}

