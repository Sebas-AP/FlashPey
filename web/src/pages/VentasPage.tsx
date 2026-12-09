import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { listCharges, type ChargeListItem } from "../api";
import { loadSession, clearSession } from "../session";

function formatPesos(cents: number): string {
  return (cents / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN" });
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function downloadCsv(date: string, charges: ChargeListItem[]) {
  const header = "hora,monto,estado,metodo,concepto\n";
  const rows = charges
    .map((c) =>
      [new Date(c.createdAt).toLocaleTimeString("es-MX"), (c.amountCents / 100).toFixed(2), c.status, c.method ?? "", c.concept ?? ""]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(",")
    )
    .join("\n");
  const blob = new Blob([header + rows], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `corte-de-caja-${date}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function VentasPage() {
  const navigate = useNavigate();
  const session = loadSession();
  const [date, setDate] = useState(todayIso());
  const [data, setData] = useState<{ charges: ChargeListItem[]; totals: { totalCents: number; count: number; averageCents: number } } | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!session) {
      navigate("/app");
      return;
    }
    listCharges(session.token, date)
      .then(setData)
      .catch(() => setError("no se pudieron cargar las ventas"));
  }, [session, date, navigate]);

  if (!session) return null;

  return (
    <div className="screen ventas">
      <div className="ventas-header">
        <h2>Ventas — {session.name}</h2>
        <button
          onClick={() => {
            clearSession();
            navigate("/app");
          }}
        >
          Salir
        </button>
      </div>

      <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />

      {error && <p className="error">{error}</p>}

      {data && (
        <>
          <div className="totales">
            <div>
              <strong>{formatPesos(data.totals.totalCents)}</strong>
              <span>cobrado hoy</span>
            </div>
            <div>
              <strong>{data.totals.count}</strong>
              <span>ventas</span>
            </div>
            <div>
              <strong>{formatPesos(data.totals.averageCents)}</strong>
              <span>ticket promedio</span>
            </div>
          </div>

          <button disabled={data.charges.length === 0} onClick={() => downloadCsv(date, data.charges)}>
            Exportar corte de caja (CSV)
          </button>

          <table>
            <thead>
              <tr>
                <th>Hora</th>
                <th>Monto</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              {data.charges.map((c) => (
                <tr key={c.chargeId}>
                  <td>{new Date(c.createdAt).toLocaleTimeString("es-MX")}</td>
                  <td>{formatPesos(c.amountCents)}</td>
                  <td>{c.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
