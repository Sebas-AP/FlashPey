import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { getPlate, getChargeStatus, createCodiPush, createPaymentLink, type PlateResponse, type ChargeStatus } from "../api";

function formatPesos(cents: number): string {
  return (cents / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN" });
}

export default function PlatePage() {
  const { slug = "" } = useParams();
  const [plate, setPlate] = useState<PlateResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [trackedChargeId, setTrackedChargeId] = useState<string | null>(null);
  const [status, setStatus] = useState<ChargeStatus | null>(null);
  const [phone, setPhone] = useState("");
  const [showPhoneForm, setShowPhoneForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Mientras no haya un cobro "fijado" para seguir, hacemos polling de la placa.
  useEffect(() => {
    if (trackedChargeId) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await getPlate(slug);
        if (cancelled) return;
        setPlate(res);
        setError(null);
        if (res.charge) setTrackedChargeId(res.charge.id);
      } catch {
        if (!cancelled) setError("no se pudo conectar con el negocio");
      }
    };
    poll();
    const interval = setInterval(poll, 2000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [slug, trackedChargeId]);

  // Una vez que hay un cobro, seguimos SU estado directamente (sobrevive a que
  // el negocio limpie activeChargeId de la placa al pagarse).
  useEffect(() => {
    if (!trackedChargeId) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await getChargeStatus(trackedChargeId);
        if (!cancelled) setStatus(res);
      } catch {
        // ignorar errores de polling transitorios
      }
    };
    poll();
    const interval = setInterval(poll, 2000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [trackedChargeId]);

  async function payWithCodi() {
    setBusy(true);
    setActionError(null);
    try {
      await createCodiPush(slug, phone);
      setShowPhoneForm(false);
    } catch {
      setActionError("no se pudo enviar el push de CoDi, intenta escanear el QR desde tu app bancaria");
    } finally {
      setBusy(false);
    }
  }

  async function payWithCard() {
    setBusy(true);
    setActionError(null);
    try {
      const { url } = await createPaymentLink(slug);
      window.location.href = url;
    } catch {
      setActionError("no se pudo generar el link de pago");
      setBusy(false);
    }
  }

  if (error) return <div className="screen center">{error}</div>;
  if (!plate) return <div className="screen center">Cargando…</div>;

  if (status?.status === "PAID") {
    return (
      <div className="screen success">
        <h1>¡Pagado!</h1>
        <p className="amount">{formatPesos(status.amountCents)}</p>
        <p>Folio: {status.id.slice(0, 12)}</p>
        <p>{status.paidAt ? new Date(status.paidAt).toLocaleString("es-MX") : ""}</p>
      </div>
    );
  }

  if (!plate.charge) {
    return (
      <div className="screen center">
        <h2>{plate.merchantName}</h2>
        <p>Esperando a que el negocio capture el monto…</p>
      </div>
    );
  }

  const charge = plate.charge;
  return (
    <div className="screen">
      <h2>{plate.merchantName}</h2>
      <p className="amount">{formatPesos(charge.amountCents)}</p>
      {charge.concept && <p className="concept">{charge.concept}</p>}

      {actionError && <p className="error">{actionError}</p>}

      {showPhoneForm ? (
        <div className="stack">
          <input
            inputMode="numeric"
            placeholder="10 dígitos, sin +52"
            value={phone}
            onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
          />
          <button className="big" disabled={busy || phone.length !== 10} onClick={payWithCodi}>
            Enviar push de CoDi
          </button>
        </div>
      ) : (
        <div className="stack">
          <button className="big primary" disabled={busy} onClick={() => setShowPhoneForm(true)}>
            Pagar con CoDi
          </button>
          <button className="big" disabled={busy} onClick={payWithCard}>
            Pagar con tarjeta
          </button>
        </div>
      )}
    </div>
  );
}
