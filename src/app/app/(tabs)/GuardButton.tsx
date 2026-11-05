"use client";

import { useOptimistic, useState, useTransition } from "react";
import { Shield, ShieldCheck } from "lucide-react";
import { setGuardAction } from "../actions";

/** «Охрана»: включается на стоящем байке; сдвинется — тревога курьеру и в Велибери. */
export function GuardButton({ on, disabled }: { on: boolean; disabled?: boolean }) {
  const [state, setState] = useOptimistic(on);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const toggle = () =>
    start(async () => {
      setError(null);
      setState(!state);
      const r = await setGuardAction(!state);
      if (!r.ok) setError(r.error);
    });

  return (
    <>
      <button type="button" className="m-action" aria-pressed={state} onClick={toggle} disabled={pending || disabled}>
        {state ? <ShieldCheck size={26} aria-hidden /> : <Shield size={26} aria-hidden />}
        {state ? "На охране" : "Охрана"}
      </button>
      {error && (
        <div className="m-error" role="alert" style={{ gridColumn: "1 / -1" }}>
          {error}
        </div>
      )}
    </>
  );
}
