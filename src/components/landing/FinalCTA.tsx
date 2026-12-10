export function FinalCTA({ onPrimaryClick }: { onPrimaryClick: () => void }) {
  return (
    <section className="rounded-[34px] border border-primary/20 bg-surface px-5 py-10 text-center sm:px-7 sm:py-12">
      <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">Listo para ordenar tus cobros</p>
      <h2 className="mx-auto mt-4 max-w-4xl text-[2rem] font-semibold leading-tight text-white sm:text-[2.9rem]">
        Crea tu cuenta y empieza a cobrar con mas control desde hoy
      </h2>
      <p className="mx-auto mt-4 max-w-2xl text-base leading-7 text-muted">
        Menos tiempo persiguiendo pagos. Mas tiempo haciendo crecer tu academia.
      </p>
      <button
        type="button"
        onClick={onPrimaryClick}
        className="mt-8 inline-flex min-h-12 items-center justify-center rounded-[18px] bg-primary px-8 py-3 text-sm font-semibold text-bg transition hover:bg-secondary"
      >
        Crear cuenta
      </button>
    </section>
  );
}
