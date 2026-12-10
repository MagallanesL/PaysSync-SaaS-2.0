import { Panel } from "../ui/Panel";
import { QuickStartGuide } from "./QuickStartGuide";
import { useGettingStarted } from "./common/useGettingStarted";

export function GettingStartedSettings() {
  const { enabled, setEnabled, persisted } = useGettingStarted();
  return (
    <Panel title="Ayuda y primeros pasos" description="Elegí si querés ver la guía de puesta en marcha en Inicio.">
      <label className="flex cursor-pointer items-start gap-3 rounded-brand border border-neutral-700 bg-bg p-4">
        <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} className="mt-1 h-5 w-5 shrink-0 accent-primary" />
        <span>
          <span className="block text-sm font-medium text-text">Mostrar «Empezá por acá» en Inicio</span>
          <span className="mt-1 block text-sm text-muted">Aparece mientras falten pasos para empezar a cobrar. Podés ocultarla aunque todavía no los hayas completado.</span>
          <span className="mt-2 block text-xs text-muted">Se recuerda para tu usuario y este centro en este navegador.</span>
        </span>
      </label>
      {persisted !== null ? <p role="status" className="mt-3 text-sm text-muted">{persisted ? "Preferencia guardada." : "Preferencia aplicada durante esta sesión. El navegador no permitió guardarla para la próxima visita."}</p> : null}
      <details className="mt-4 rounded-brand border border-neutral-700 p-4">
        <summary className="cursor-pointer text-sm font-medium text-primary">¿Cómo se usa PaySync? Consultar la guía</summary>
        <div className="mt-4"><QuickStartGuide /></div>
      </details>
    </Panel>
  );
}
