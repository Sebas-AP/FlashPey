import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { login } from "../api";
import { saveSession } from "../session";

export default function LoginPage() {
  const navigate = useNavigate();
  const [merchantId, setMerchantId] = useState("demo");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const session = await login(merchantId, pin);
      saveSession(session);
      navigate("/app/cobrar");
    } catch {
      setError("negocio o PIN incorrecto");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="screen center">
      <h1>Flash Pay</h1>
      <div className="stack">
        <input placeholder="negocio" value={merchantId} onChange={(e) => setMerchantId(e.target.value)} />
        <input
          inputMode="numeric"
          placeholder="PIN de 4 dígitos"
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
        />
        {error && <p className="error">{error}</p>}
        <button className="big primary" disabled={busy || pin.length !== 4} onClick={submit}>
          Entrar
        </button>
      </div>
    </div>
  );
}
