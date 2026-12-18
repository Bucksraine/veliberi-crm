"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";

export function DocumentActions({ contractId, versions, canGenerate }: { contractId: number; versions: number; canGenerate: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>, kind: "signed" | "docx") {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      const result = await fetch("/api/contracts/" + contractId + "/" + kind, {
        method: "POST", body: kind === "signed" ? new FormData(form) : undefined,
      });
      const data = await result.json();
      if (!result.ok) throw new Error(data.error);
      form.reset();
      setMessage(kind === "signed" ? "Подписанный экземпляр сохранён" : "Версия DOCX сохранена");
      router.refresh();
    } catch (error) {
      setFailed(true);
      setMessage(error instanceof Error && error.message ? error.message : "Не удалось сохранить документ");
    } finally { setBusy(false); }
  }

  return <>
    {canGenerate && <form onSubmit={(event) => submit(event, "docx")}>
      <button className="btn btn-dark" disabled={busy}>{versions ? "Сформировать новую версию" : "Сформировать DOCX"}</button>
    </form>}
    <form className="card pad-lg" onSubmit={(event) => submit(event, "signed")} style={{ display: "grid", gap: 12 }}>
      <h2 className="h2">Подписанный экземпляр</h2>
      <div className="field">
        <label htmlFor="signed-files">Один PDF или до 8 фотографий страниц</label>
        <input id="signed-files" name="files" className="input" type="file" accept=".pdf,.jpg,.jpeg,.png" multiple required disabled={busy} />
      </div>
      <button className="btn btn-dark" style={{ justifySelf: "start" }} disabled={busy}><Upload size={16} aria-hidden /> Загрузить экземпляр</button>
    </form>
    {message && <div className={failed ? "alert error" : "alert ok"} role={failed ? "alert" : "status"}>{message}</div>}
  </>;
}
