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
import { Link } from "react-router-dom";
import { useDialog } from "../../components/app/common/useDialog";
import { Panel } from "../../components/ui/Panel";
import { useAuth } from "../../contexts/AuthContext";
import { formatBillingType, formatMembershipStatus } from "../../lib/display";
import { db } from "../../lib/firebase";
import type { FeeCategory, FeePaymentMode } from "../../lib/fees";
import { DEFAULT_PLATFORM_CONFIG, getPlanLabel, getPlanLimit, normalizePlatformConfig, type PlatformConfig } from "../../lib/plans";
import type { AcademyPlan } from "../../lib/types";

interface Student {
  id: string;
  fullName: string;
  dni: string;
  birthDate: string;
  phone: string;
  emergencyContactName: string;
  contactPhone: string;
  allergies: string;
  status: "active" | "inactive";
  disciplines?: AssignedDiscipline[];
}

interface AssignedDiscipline {
  disciplineId: string;
  name: string;
  billingType: FeeCategory;
  paymentMode?: FeePaymentMode;
  allowPartial?: boolean;
  price: number;
}

interface DisciplineOption extends AssignedDiscipline {
  id: string;
  active: boolean;
}

interface StudentFormState {
  fullName: string;
  dni: string;
  birthDate: string;
  phone: string;
  emergencyContactName: string;
  contactPhone: string;
  allergies: string;
  disciplineIds: string[];
}

const emptyForm: StudentFormState = {
  fullName: "",
  dni: "",
  birthDate: "",
  phone: "",
  emergencyContactName: "",
  contactPhone: "",
  allergies: "",
  disciplineIds: []
};

function sortStudents(items: Student[]) {
  return [...items].sort((a, b) => {
    if (a.status !== b.status) {
      return a.status === "active" ? -1 : 1;
    }
    return a.fullName.localeCompare(b.fullName, "es", { sensitivity: "base" });
  });
}

function buildWhatsAppLink(phone: string) {
  const normalizedPhone = phone.replace(/\D/g, "");
  if (!normalizedPhone) return null;
  return `https://wa.me/${normalizedPhone}`;
}

function calculateAge(birthDate: string) {
  if (!birthDate) return null;

  const parsedDate = new Date(`${birthDate}T00:00:00`);
  if (Number.isNaN(parsedDate.getTime())) return null;

  const today = new Date();
  let age = today.getFullYear() - parsedDate.getFullYear();
  const monthDiff = today.getMonth() - parsedDate.getMonth();
  const hasNotHadBirthdayYet = monthDiff < 0 || (monthDiff === 0 && today.getDate() < parsedDate.getDate());

  if (hasNotHadBirthdayYet) age -= 1;
  return age >= 0 ? age : null;
}

function formatAgeLabel(birthDate: string) {
  const age = calculateAge(birthDate);
  return age === null ? "-" : `${age} años`;
}

function splitStudentName(fullName: string) {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: "", lastName: "" };
  if (parts.length === 1) return { firstName: parts[0], lastName: "" };

  return {
    firstName: parts.slice(0, -1).join(" "),
    lastName: parts[parts.length - 1] ?? ""
  };
}

function getStudentExportRows(students: Student[]) {
  return students.map((student) => {
    const { firstName, lastName } = splitStudentName(student.fullName);
    return {
      lastName,
      firstName,
      dni: student.dni,
      birthDate: student.birthDate,
      discipline: student.disciplines?.map((discipline) => discipline.name).join(", ") ?? ""
    };
  });
}

function escapeCsvCell(value: string) {
  const normalized = value.replace(/"/g, "\"\"");
  return /[;"\n\r]/.test(normalized) ? `"${normalized}"` : normalized;
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function downloadBlob(filename: string, content: Blob) {
  const url = URL.createObjectURL(content);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildExportFilename(prefix: string) {
  const date = new Date().toISOString().slice(0, 10);
  return `${prefix}-${date}`;
}

function normalizeSearchValue(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function StudentsPage() {
  const { membership, canWriteAcademyData, isPreviewMode } = useAuth();
  const [students, setStudents] = useState<Student[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<StudentFormState>(emptyForm);
  const [plan, setPlan] = useState<AcademyPlan>("basic");
  const [platformConfig, setPlatformConfig] = useState<PlatformConfig>(DEFAULT_PLATFORM_CONFIG);
  const [error, setError] = useState<string | null>(null);
  const [disciplines, setDisciplines] = useState<DisciplineOption[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const academyPath = membership ? `academies/${membership.academyId}` : null;

  async function loadStudents() {
    if (isPreviewMode) {
      setStudents(
        sortStudents([
          {
            id: "student-1",
            fullName: "Ana Perez",
            dni: "45111222",
            birthDate: "2012-04-03",
            phone: "11-5555-1111",
            emergencyContactName: "Laura Perez",
            contactPhone: "11-4444-1111",
            allergies: "Alergia al mani",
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
            dni: "43888999",
            birthDate: "2009-09-18",
            phone: "11-5555-2222",
            emergencyContactName: "Carlos Diaz",
            contactPhone: "11-4444-2222",
            allergies: "",
            status: "inactive",
            disciplines: []
          }
        ])
      );
      setDisciplines([
        {
          id: "disc-1",
          disciplineId: "disc-1",
          name: "Freestyle",
          billingType: "monthly_fee",
          paymentMode: "monthly",
          allowPartial: false,
          price: 20000,
          active: true
        },
        {
          id: "disc-2",
          disciplineId: "disc-2",
          name: "Indumentaria",
          billingType: "uniform",
          paymentMode: "one_time",
          allowPartial: true,
          price: 12000,
          active: true
        }
      ]);
      setPlan("pro");
      return;
    }

    if (!academyPath || !membership) return;
    const [studentsSnap, academySnap, disciplinesSnap, configSnap] = await Promise.all([
      getDocs(query(collection(db, `${academyPath}/students`), orderBy("fullName", "asc"))),
      getDoc(doc(db, "academies", membership.academyId)),
      getDocs(query(collection(db, `${academyPath}/disciplines`), orderBy("name", "asc"))),
      getDoc(doc(db, "platform", "config"))
    ]);
    setStudents(
      sortStudents(
        studentsSnap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            fullName: String(data.fullName ?? ""),
            dni: String(data.dni ?? ""),
            birthDate: String(data.birthDate ?? ""),
            phone: String(data.phone ?? ""),
            emergencyContactName: String(data.emergencyContactName ?? ""),
            contactPhone: String(data.contactPhone ?? ""),
            allergies: String(data.allergies ?? ""),
            status: (data.status as Student["status"]) ?? "active",
            disciplines: (data.disciplines as AssignedDiscipline[] | undefined) ?? []
          };
        })
      )
    );
    setDisciplines(
      disciplinesSnap.docs.map((d) => ({
        id: d.id,
        disciplineId: d.id,
        name: String(d.data().name ?? ""),
        billingType: d.data().billingType as DisciplineOption["billingType"],
        paymentMode: (d.data().paymentMode as DisciplineOption["paymentMode"] | undefined) ?? undefined,
        allowPartial: Boolean(d.data().allowPartial ?? false),
        price: Number(d.data().price ?? 0),
        active: Boolean(d.data().active ?? true)
      }))
    );
    if (academySnap.exists()) {
      setPlan(academySnap.data().plan as AcademyPlan);
    }
    setPlatformConfig(normalizePlatformConfig(configSnap.exists() ? configSnap.data() : undefined));
  }

  useEffect(() => {
    setLoading(true);
    setLoadError(false);
    void loadStudents().catch(() => setLoadError(true)).finally(() => setLoading(false));
  }, [academyPath, isPreviewMode]);

  const maxStudents = useMemo(() => getPlanLimit(platformConfig, plan), [plan, platformConfig]);

  useDialog(isModalOpen, "student-modal-title", closeModal);

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWriteAcademyData || !academyPath || isPreviewMode || saving) return;

    setError(null);
    if (!form.fullName.trim()) {
      setError("Escribí el nombre del alumno para continuar.");
      return;
    }
    if (!editingId && maxStudents !== null && students.filter((student) => student.status === "active").length >= maxStudents) {
      setError(`Límite alcanzado para plan ${getPlanLabel(platformConfig, plan)}: ${maxStudents} alumnos activos.`);
      return;
    }

    const assignedDisciplines = disciplines
      .filter((discipline) => form.disciplineIds.includes(discipline.id))
      .map((discipline) => ({
        disciplineId: discipline.id,
        name: discipline.name,
        billingType: discipline.billingType,
        paymentMode: discipline.paymentMode,
        allowPartial: discipline.allowPartial,
        price: discipline.price
      }));

    const payload = {
      fullName: form.fullName.trim(),
      dni: form.dni.trim(),
      birthDate: form.birthDate,
      phone: form.phone,
      emergencyContactName: form.emergencyContactName.trim(),
      contactPhone: form.contactPhone,
      allergies: form.allergies.trim(),
      status: editingId ? students.find((student) => student.id === editingId)?.status ?? "active" : "active",
      disciplines: assignedDisciplines,
      updatedAt: serverTimestamp()
    };

    setSaving(true);
    try {
      if (editingId) {
        await updateDoc(doc(db, `${academyPath}/students`, editingId), payload);
      } else {
        await addDoc(collection(db, `${academyPath}/students`), { ...payload, createdAt: serverTimestamp() });
      }
      closeModal();
      setNotice("Alumno guardado. Entrá a Cuotas y cobros para ver sus cuotas.");
      try { await loadStudents(); } catch { setLoadError(true); }
    } catch {
      setError("No pudimos guardar al alumno. Revisá tu conexión y volvé a intentar.");
    } finally { setSaving(false); }
  }

  async function handleToggleStatus(student: Student) {
    if (!canWriteAcademyData || isPreviewMode) return;

    const nextStatus: Student["status"] = student.status === "active" ? "inactive" : "active";
    if (academyPath) {
      await updateDoc(doc(db, `${academyPath}/students`, student.id), {
        status: nextStatus,
        updatedAt: serverTimestamp()
      });
      await loadStudents();
      return;
    }

    setStudents((prev) =>
      sortStudents(prev.map((item) => (item.id === student.id ? { ...item, status: nextStatus } : item)))
    );
  }

  function openCreateModal() {
    setEditingId(null);
    setForm(emptyForm);
    setError(null);
    setIsModalOpen(true);
  }

  function onEdit(student: Student) {
    setEditingId(student.id);
    setForm({
      fullName: student.fullName,
      dni: student.dni,
      birthDate: student.birthDate,
      phone: student.phone,
      emergencyContactName: student.emergencyContactName,
      contactPhone: student.contactPhone,
      allergies: student.allergies,
      disciplineIds: (student.disciplines ?? []).map((discipline) => discipline.disciplineId)
    });
    setError(null);
    setIsModalOpen(true);
  }

  function closeModal() {
    if (saving) return;
    setIsModalOpen(false);
    setEditingId(null);
    setForm(emptyForm);
    setError(null);
  }

  function handleExportExcel() {
    const rows = getStudentExportRows(students);
    const headers = ["Apellido", "Nombre", "DNI", "Fecha de nacimiento", "Actividad"];
    const csv = [
      headers.join(";"),
      ...rows.map((row) =>
        [row.lastName, row.firstName, row.dni, row.birthDate, row.discipline]
          .map((value) => escapeCsvCell(value))
          .join(";")
      )
    ].join("\r\n");

    downloadBlob(`${buildExportFilename("alumnos")}.csv`, new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8;" }));
  }

  function handleExportPdf() {
    const rows = getStudentExportRows(students);
    const exportWindow = window.open("", "_blank", "width=960,height=720");
    if (!exportWindow) return;

    const tableRows = rows
      .map(
        (row) => `
          <tr>
            <td>${escapeHtml(row.lastName || "-")}</td>
            <td>${escapeHtml(row.firstName || "-")}</td>
            <td>${escapeHtml(row.dni || "-")}</td>
            <td>${escapeHtml(row.birthDate || "-")}</td>
            <td>${escapeHtml(row.discipline || "-")}</td>
          </tr>`
      )
      .join("");

    exportWindow.document.write(`<!DOCTYPE html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <title>Listado de alumnos</title>
    <style>
      body { font-family: Arial, sans-serif; margin: 24px; color: #0f172a; }
      h1 { margin: 0 0 8px; font-size: 22px; }
      p { margin: 0 0 16px; color: #475569; font-size: 12px; }
      table { width: 100%; border-collapse: collapse; font-size: 12px; }
      th, td { border: 1px solid #cbd5e1; padding: 8px; text-align: left; vertical-align: top; }
      th { background: #e2e8f0; }
      @media print { body { margin: 12px; } }
    </style>
  </head>
  <body>
    <h1>Listado de alumnos</h1>
    <p>Generado el ${escapeHtml(new Date().toLocaleDateString("es-AR"))}</p>
    <table>
      <thead>
        <tr>
          <th>Apellido</th>
          <th>Nombre</th>
          <th>DNI</th>
          <th>Fecha de nacimiento</th>
          <th>Actividad</th>
        </tr>
      </thead>
      <tbody>
        ${tableRows || '<tr><td colspan="5">No hay alumnos para exportar.</td></tr>'}
      </tbody>
    </table>
  </body>
</html>`);
    exportWindow.document.close();
    exportWindow.focus();
    window.setTimeout(() => exportWindow.print(), 250);
  }

  const activeStudents = students.filter((student) => student.status === "active").length;
  const filteredStudents = useMemo(() => {
    const normalizedSearch = normalizeSearchValue(searchTerm);
    if (!normalizedSearch) return students;

    return students.filter((student) => normalizeSearchValue(student.fullName).includes(normalizedSearch));
  }, [searchTerm, students]);
  const hasStudents = students.length > 0;
  const hasFilteredStudents = filteredStudents.length > 0;

  return (
    <>
      <Panel
        title="Alumnos"
        description="Agregá a cada alumno y elegí las actividades que realiza. Podés completar sus otros datos más adelante."
        action={
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={!hasStudents}
              className="rounded-brand border border-slate-600 px-3 py-2 text-xs font-semibold text-muted hover:border-primary hover:text-primary disabled:opacity-40"
            >
              Exportar Excel
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={!hasStudents}
              className="rounded-brand border border-slate-600 px-3 py-2 text-xs font-semibold text-muted hover:border-primary hover:text-primary disabled:opacity-40"
            >
              Exportar PDF
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              disabled={!canWriteAcademyData || isPreviewMode || loading || loadError}
              className="rounded-brand bg-primary px-3 py-2 text-xs font-semibold text-bg disabled:opacity-40"
            >
              Agregar alumno
            </button>
          </div>
        }
      >
        {notice ? <p role="status" className="mb-4 rounded-brand border border-secondary/30 bg-secondary/10 p-3 text-sm text-secondary">{notice} <Link to="/app/fees" className="underline">Ver cuotas →</Link></p> : null}
        {loading ? <p role="status" className="mb-4 text-sm text-muted">Cargando alumnos…</p> : null}
        {loadError ? <p role="alert" className="mb-4 text-sm text-danger">No pudimos cargar los alumnos. Revisá tu conexión y recargá la página.</p> : null}
        <div className="mb-3 rounded-brand border border-primary/30 bg-primary/10 p-3 shadow-[0_0_0_1px_rgba(0,209,255,0.08)]">
          <label htmlFor="student-search" className="mb-2 block text-sm font-medium text-primary">Buscar por nombre del alumno</label>
          <input
            type="search"
            id="student-search"
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            placeholder="Buscar alumno por nombre y apellido"
            className="w-full rounded-brand border border-primary/40 bg-surface px-3 py-2 text-sm text-text outline-none placeholder:text-slate-400 focus:border-primary focus:ring-2 focus:ring-primary/20"
          />
        </div>
        <p className="mb-3 text-xs text-muted">
          Plan actual: <span className="uppercase text-primary">{getPlanLabel(platformConfig, plan)}</span> | Límite: {maxStudents ?? "Ilimitado"} | Activos: {activeStudents} | Total: {students.length}
        </p>
        {loading || loadError ? null : hasFilteredStudents ? (
          <>
            <div className="space-y-3 md:hidden">
              {filteredStudents.map((student) => (
                <article
                  key={student.id}
                  className={`rounded-brand border border-slate-800 bg-bg p-4 ${student.status === "inactive" ? "opacity-80" : ""}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-text">{student.fullName}</p>
                      <p className="text-sm text-muted">Edad: {formatAgeLabel(student.birthDate)}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleToggleStatus(student)}
                      disabled={!canWriteAcademyData || isPreviewMode || loading || loadError}
                      className={`shrink-0 rounded-brand px-2 py-1 text-xs font-semibold transition disabled:opacity-40 ${
                        student.status === "active"
                          ? "bg-secondary/15 text-secondary hover:bg-secondary/25"
                          : "bg-danger/15 text-danger hover:bg-danger/25"
                      }`}
                    >
                      {formatMembershipStatus(student.status)}
                    </button>
                  </div>

                  <div className="mt-3 grid gap-2 text-sm text-muted">
                    <MobileInfo label="DNI" value={student.dni || "-"} />
                    <MobileInfo label="Fecha de nacimiento" value={student.birthDate || "-"} />
                    <MobileInfo label="Teléfono" value={student.phone || "-"} />
                    <MobileInfo label="Contacto" value={student.emergencyContactName || "-"} />
                    <MobileInfo label="WhatsApp urgencia" value={student.contactPhone || "-"} href={buildWhatsAppLink(student.contactPhone)} />
                    <MobileInfo label="Alergias" value={student.allergies || "-"} />
                  </div>

                  <div className="mt-4">
                    <button
                      type="button"
                      disabled={!canWriteAcademyData || isPreviewMode || loading || loadError}
                      onClick={() => onEdit(student)}
                      className="w-full rounded-brand border border-slate-600 px-3 py-2 text-xs text-muted hover:border-primary hover:text-primary disabled:opacity-40"
                    >
                      Editar
                    </button>
                  </div>
                </article>
              ))}
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="min-w-full text-sm">
                <thead className="text-left text-muted">
                  <tr>
                    <th className="px-3 py-2">Nombre</th>
                    <th className="px-3 py-2">DNI</th>
                    <th className="px-3 py-2">Edad</th>
                    <th className="px-3 py-2">Nacimiento</th>
                    <th className="px-3 py-2">Teléfono</th>
                    <th className="px-3 py-2">Contacto</th>
                    <th className="px-3 py-2">Teléfono urgencia</th>
                    <th className="px-3 py-2">Alergias</th>
                    <th className="px-3 py-2">Estado</th>
                    <th className="px-3 py-2">Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredStudents.map((student) => (
                    <tr key={student.id} className={`border-t border-slate-800 ${student.status === "inactive" ? "opacity-80" : ""}`}>
                      <td className="px-3 py-3">{student.fullName}</td>
                      <td className="px-3 py-3 text-muted">{student.dni || "-"}</td>
                      <td className="px-3 py-3 text-muted">{formatAgeLabel(student.birthDate)}</td>
                      <td className="px-3 py-3 text-muted">{student.birthDate || "-"}</td>
                      <td className="px-3 py-3 text-muted">{student.phone || "-"}</td>
                      <td className="px-3 py-3 text-muted">{student.emergencyContactName || "-"}</td>
                      <td className="px-3 py-3 text-muted">
                        {buildWhatsAppLink(student.contactPhone) ? (
                          <a
                            href={buildWhatsAppLink(student.contactPhone) ?? "#"}
                            target="_blank"
                            rel="noreferrer"
                            className="text-primary underline-offset-2 hover:underline"
                          >
                            {student.contactPhone}
                          </a>
                        ) : (
                          student.contactPhone || "-"
                        )}
                      </td>
                      <td className="max-w-[220px] px-3 py-3 text-muted">{student.allergies || "-"}</td>
                      <td className="px-3 py-3">
                        <button
                          type="button"
                          onClick={() => void handleToggleStatus(student)}
                          disabled={!canWriteAcademyData || isPreviewMode || loading || loadError}
                          className={`rounded-brand px-2 py-1 text-xs font-semibold transition disabled:opacity-40 ${
                            student.status === "active"
                              ? "bg-secondary/15 text-secondary hover:bg-secondary/25"
                              : "bg-danger/15 text-danger hover:bg-danger/25"
                          }`}
                        >
                          {formatMembershipStatus(student.status)}
                        </button>
                      </td>
                      <td className="px-3 py-3">
                        <button
                          type="button"
                          disabled={!canWriteAcademyData || isPreviewMode || loading || loadError}
                          onClick={() => onEdit(student)}
                          className="rounded-brand border border-slate-600 px-2 py-1 text-xs text-muted hover:border-primary hover:text-primary disabled:opacity-40"
                        >
                          Editar
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : hasStudents ? (
          <EmptyState
            title="No se encontraron alumnos"
            description="Prueba buscando por nombre o apellido con otra combinación."
          />
        ) : (
          <EmptyState
            title="Agregá tu primer alumno"
            description="Tocá Agregar alumno, escribí su nombre y elegí las actividades que realiza."
          />
        )}
      </Panel>

      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="student-modal-title"
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-brand border border-slate-700/80 bg-surface p-4 shadow-soft"
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 id="student-modal-title" className="font-display text-lg text-text">
                  {editingId ? "Editar alumno" : "Nuevo alumno"}
                </h2>
                <p className="mt-1 text-xs text-muted">
                  Completá el nombre y elegí sus actividades. Los demás datos son opcionales.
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

            <form onSubmit={(e) => void handleSave(e)} className="grid gap-4 text-sm">
              <SectionTitle title="Datos del alumno" />
              <div className="grid gap-3 md:grid-cols-2">
                <Field
                  label="Nombre completo"
                  value={form.fullName}
                  onChange={(value) => setForm((prev) => ({ ...prev, fullName: value }))}
                />
                <Field label="Teléfono (opcional)" type="tel" required={false} value={form.phone} onChange={(value) => setForm((prev) => ({ ...prev, phone: value }))} />
              </div>

              <details className="rounded-brand border border-slate-700 p-3">
                <summary className="cursor-pointer text-sm text-primary">Más datos del alumno (opcional)</summary>
                <div className="mt-4 grid gap-4">
                <Field label="DNI (opcional)" required={false} value={form.dni} onChange={(value) => setForm((prev) => ({ ...prev, dni: value }))} />
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="grid gap-1">
                    Fecha de nacimiento
                    <div className="flex items-center gap-3 rounded-brand border border-slate-600 bg-bg px-3 py-2">
                      <input
                        type="date"
                        value={form.birthDate}
                        onChange={(e) => setForm((prev) => ({ ...prev, birthDate: e.target.value }))}
                        className="min-w-0 flex-1 bg-transparent outline-none"
                      />
                      <span className="rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-primary">
                        Edad: {formatAgeLabel(form.birthDate)}
                      </span>
                    </div>
                  </label>
                </div>

                <SectionTitle title="Datos de urgencia" />
                <div className="grid gap-3 md:grid-cols-2">
                  <Field
                    label="Nombre del contacto"
                    value={form.emergencyContactName}
                    onChange={(value) => setForm((prev) => ({ ...prev, emergencyContactName: value }))}
                    required={false}
                  />
                  <Field
                    label="Teléfono de contacto"
                    value={form.contactPhone}
                    onChange={(value) => setForm((prev) => ({ ...prev, contactPhone: value }))}
                    required={false}
                  />
                </div>

                <TextArea
                  label="Alergias"
                  value={form.allergies}
                  onChange={(value) => setForm((prev) => ({ ...prev, allergies: value }))}
                  placeholder="Ej: alergia al mani, asma, requiere medicacion, etc."
                />
                </div>
              </details>

              <SectionTitle title="¿Qué actividades realiza?" />
              <p className="-mt-2 text-xs text-muted">Elegí una o más. Sus cuotas se generan cuando entrás a Cuotas y cobros.</p>
              <div className="grid gap-2 rounded-brand border border-slate-700 bg-bg p-3">
                {disciplines.filter((discipline) => discipline.active).length > 0 ? (
                  disciplines
                    .filter((discipline) => discipline.active)
                    .map((discipline) => (
                      <label key={discipline.id} className="flex items-center justify-between gap-3 text-sm text-muted">
                        <span>
                          {discipline.name} <span className="text-xs uppercase">({formatBillingType(discipline.billingType)})</span>
                        </span>
                        <span className="flex items-center gap-3">
                          <span className="text-[11px] text-muted">
                            {(discipline.paymentMode ?? (discipline.billingType === "monthly_fee" ? "monthly" : "one_time")) === "monthly"
                              ? "Mensual"
                              : discipline.allowPartial
                                ? "Entrega parcial"
                                : "Único"}
                          </span>
                          <span className="text-primary">${discipline.price}</span>
                          <input
                            type="checkbox"
                            checked={form.disciplineIds.includes(discipline.id)}
                            onChange={(event) =>
                              setForm((prev) => ({
                                ...prev,
                                disciplineIds: event.target.checked
                                  ? [...prev.disciplineIds, discipline.id]
                                  : prev.disciplineIds.filter((id) => id !== discipline.id)
                              }))
                            }
                          />
                        </span>
                      </label>
                    ))
                ) : (
                  <p className="text-sm text-muted">Primero necesitás una actividad con su precio. <Link to="/app/disciplinas" className="text-primary underline">Ir a crear una actividad →</Link></p>
                )}
              </div>

              {error && <p role="alert" className="text-sm text-danger">{error}</p>}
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
                  {saving ? "Guardando…" : editingId ? "Guardar cambios" : "Guardar alumno"}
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

function MobileInfo({ label, value, href }: { label: string; value: string; href?: string | null }) {
  return (
    <div className="grid gap-1">
      <p className="text-[11px] uppercase tracking-wide text-muted">{label}</p>
      {href ? (
        <a href={href} target="_blank" rel="noreferrer" className="break-words text-primary underline-offset-2 hover:underline">
          {value}
        </a>
      ) : (
        <p className="break-words text-text">{value}</p>
      )}
    </div>
  );
}

function SectionTitle({ title }: { title: string }) {
  return (
    <div className="border-t border-slate-700 pt-4 first:border-t-0 first:pt-0">
      <p className="text-xs uppercase tracking-wide text-muted">{title}</p>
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
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-brand border border-slate-600 bg-bg px-3 py-2 outline-none focus:border-primary"
        required={required}
      />
    </label>
  );
}

function TextArea({
  label,
  value,
  onChange,
  placeholder
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="grid gap-1">
      {label}
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={3}
        placeholder={placeholder}
        className="rounded-brand border border-slate-600 bg-bg px-3 py-2 outline-none focus:border-primary"
      />
    </label>
  );
}
