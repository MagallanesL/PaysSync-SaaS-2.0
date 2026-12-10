import { Link } from "react-router-dom";

export function QuickStartGuide({ completed }: { completed?: [boolean, boolean, boolean] }) {
  const steps = [
    { title: "Creá una actividad", detail: "Indicá qué enseñás, cuánto cuesta y si se cobra cada mes o una sola vez.", to: "/app/disciplinas", action: "Ir a actividades" },
    { title: "Agregá un alumno", detail: "Cargá su nombre y elegí la actividad que realiza.", to: "/app/students", action: "Ir a alumnos" },
    { title: "Registrá un pago", detail: "Entrá a Cuotas y cobros. Las cuotas aparecen al abrir esa sección; elegí una y registrá lo recibido.", to: "/app/fees", action: "Ir a cuotas y cobros" }
  ];

  return (
    <ol className="grid gap-3 lg:grid-cols-3">
      {steps.map((step, index) => (
        <li key={step.to} className="flex flex-col rounded-brand border border-neutral-700 bg-bg p-4">
          <div className="flex items-center gap-3">
            <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${completed?.[index] ? "bg-secondary/15 text-secondary" : "bg-primary/15 text-primary"}`}>
              {completed?.[index] ? "✓" : index + 1}
            </span>
            <h3 className="text-sm font-semibold text-text">{step.title}</h3>
          </div>
          {completed?.[index] ? <p className="mt-2 text-xs text-secondary">Paso completado</p> : null}
          <p className="mb-4 mt-2 text-sm text-muted">{step.detail}</p>
          <Link to={step.to} className="mt-auto inline-flex min-h-11 items-center text-sm font-semibold text-primary hover:underline">{step.action} →</Link>
        </li>
      ))}
    </ol>
  );
}
