import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { createCharge, cancelCharge, getChargeStatus, ApiError } from "../api";
import { loadSession } from "../session";

function formatPesos(cents: number): string {
  return (cents / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN" });
}

function playBeep() {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    osc.frequency.value = 880;
    osc.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  } catch {
    // el navegador puede bloquear audio sin interacción previa; no es crítico
  }
}

export default function CobrarPage() {
  const navigate = useNavigate();
  const session = loadSession();
  const [digits, setDigits] = useState("");
  const [concept, setConcept] = useState("");
  const [charge, setCharge] = useState<{ id: string; qrImage: string | null; qrString: string } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const notifiedPaid = useRef(false);

  useEffect(() => {
    if (!session) navigate("/app");
  }, [session, navigate]);

  useEffect(() => {
    if (!charge) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await getChargeStatus(charge.id);
        if (!cancelled) setStatus(res.status);
      } catch {
        // ignorar errores transitorios de polling
      }
    };
    poll();
    const interval = setInterval(poll, 2000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [charge]);

  useEffect(() => {
    if (status === "PAID" && !notifiedPaid.current) {
      notifiedPaid.current = true;
      navigator.vibrate?.(300);
      playBeep();
    }
  }, [status]);

  const amountCents = Number(digits || "0");
  const plate = session?.plates[0];

  async function cobrar() {
    if (!session || !plate || amountCents <= 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await createCharge(session.token, plate.slug, amountCents, concept || undefined);
      setCharge({ id: res.id, qrImage: res.qrImage, qrString: res.qrString });
      setStatus("PENDING");
      notifiedPaid.current = false;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "no se pudo crear el cobro");
    } finally {
      setBusy(false);
    }
  }

  async function cancelar() {
    if (!session || !charge) return;
    setBusy(true);
    try {
      await cancelCharge(session.token, charge.id);
    } catch {
      // si ya se pagó o expiró, igual regresamos al teclado
    } finally {
      reset();
    }
  }

  function reset() {
    setCharge(null);
    setStatus(null);
    setDigits("");
    setConcept("");
    setBusy(false);
  }

  function pressDigit(d: string) {
    if (digits.length >= 9) return;
    setDigits((prev) => (prev === "0" ? d : prev + d));
  }

  if (!session || !plate) return null;

  if (status === "PAID") {
    return (
      <div className="screen success full">
        <h1>¡Pagado!</h1>
        <p className="amount">{formatPesos(amountCents)}</p>
        <button className="big" onClick={reset}>
          Nuevo cobro
        </button>
      </div>
    );
  }

  if (charge) {
    return (
      <div className="screen center">
        <p className="amount">{formatPesos(amountCents)}</p>
        {charge.qrImage ? (
          <img className="qr" src={charge.qrImage.startsWith("data:") ? charge.qrImage : `data:image/png;base64,${charge.qrImage}`} alt="QR CoDi" />
        ) : (
          <p className="qr-fallback">{charge.qrString}</p>
        )}
        <p>Esperando pago…</p>
        <button className="big" disabled={busy} onClick={cancelar}>
          Cancelar cobro
        </button>
      </div>
    );
  }

  return (
    <div className="screen">
      <p className="amount">{formatPesos(amountCents)}</p>
      <input placeholder="concepto (opcional)" value={concept} onChange={(e) => setConcept(e.target.value)} />
      {error && <p className="error">{error}</p>}
      <div className="keypad">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "borrar", "0", "cobrar"].map((key) => {
          if (key === "borrar") {
            return (
              <button key={key} onClick={() => setDigits((prev) => prev.slice(0, -1))}>
                ⌫
              </button>
            );
          }
          if (key === "cobrar") {
            return (
              <button key={key} className="primary" disabled={busy || amountCents <= 0} onClick={cobrar}>
                Cobrar
              </button>
            );
          }
          return (
            <button key={key} onClick={() => pressDigit(key)}>
              {key}
            </button>
          );
        })}
      </div>
    </div>
  );
}
