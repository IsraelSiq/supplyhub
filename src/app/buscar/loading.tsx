export default function BuscarLoading() {
  return (
    <div className="mx-auto max-w-6xl space-y-2 px-4 py-10">
      <h1 className="text-3xl font-bold tracking-tight">Buscar produtos</h1>
      <p role="status" className="text-sm text-muted-foreground">
        Carregando resultados…
      </p>
    </div>
  );
}
