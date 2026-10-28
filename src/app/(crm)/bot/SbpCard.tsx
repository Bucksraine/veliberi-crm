"use client";

import { useRef, useState, useTransition } from "react";
import { Upload } from "lucide-react";
import { removeSbpAction, setSbpLinkAction, uploadSbpAction } from "../actions";

export function SbpCard({ link, hasImage, nspk }: { link: string | null; hasImage: boolean; nspk: boolean }) {
  const file = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(link ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [v, setV] = useState(0); // сбрасывает кеш картинки после замены

  const upload = (f: File) => {
    const fd = new FormData();
    fd.set("file", f);
    start(async () => {
      const r = await uploadSbpAction(fd);
      if (!r.ok) return setMsg({ ok: false, text: r.error });
      setValue(r.data?.link ?? "");
      setV((x) => x + 1);
      setMsg(
        r.data?.link
          ? { ok: true, text: "QR загружен, ссылка на оплату считана" }
          : { ok: false, text: "Картинку сохранили, но QR на ней не прочитался. Вставьте ссылку вручную или загрузите фото чётче." },
      );
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", gap: 16, alignItems: "flex-start", flexWrap: "wrap" }}>
        <div
          style={{ width: 132, height: 132, borderRadius: 14, border: "1px dashed var(--border-input)", background: "var(--bg)", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", flex: "0 0 auto" }}
        >
          {hasImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/api/sbp-qr?v=${v}`} alt="QR для оплаты по СБП" style={{ width: "100%", height: "100%", objectFit: "contain", background: "#fff" }} />
          ) : (
            <span className="muted small" style={{ textAlign: "center", padding: 10 }}>QR не загружен</span>
          )}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, flex: "1 1 220px", minWidth: 0 }}>
          <span className="muted" style={{ fontSize: 13, lineHeight: 1.5 }}>
            Загрузите картинку QR СБП — бот покажет её курьеру и добавит кнопку «Оплатить по СБП», которая сразу открывает банк на телефоне.
          </span>
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-dark" style={{ minHeight: 40 }} onClick={() => file.current?.click()} disabled={pending}>
              <Upload size={16} aria-hidden /> {hasImage ? "Заменить QR" : "Загрузить QR"}
            </button>
            {hasImage && (
              <button
                type="button"
                className="btn btn-light"
                style={{ minHeight: 40 }}
                disabled={pending}
                onClick={() => confirm("Убрать QR? Бот будет отвечать только текстом «Как оплатить».") && start(async () => { await removeSbpAction(); setValue(""); setMsg(null); })}
              >
                Убрать
              </button>
            )}
          </div>
        </div>
      </div>
      <div className="field">
        <label htmlFor="sbp-link">Ссылка на оплату из QR</label>
        <div style={{ display: "flex", gap: 8 }}>
          <input id="sbp-link" className="input" value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://qr.nspk.ru/…" />
          <button
            type="button"
            className="btn btn-light"
            disabled={pending || value === (link ?? "")}
            onClick={() => start(async () => {
              const r = await setSbpLinkAction(value);
              setMsg(r.ok ? { ok: true, text: "Ссылка сохранена" } : { ok: false, text: r.error });
            })}
          >
            Сохранить
          </button>
        </div>
        {link && !nspk && <span className="tiny-amber" style={{ fontSize: 12 }}>Ссылка не с qr.nspk.ru — проверьте, что она открывает оплату по СБП.</span>}
      </div>
      {msg && <div className={`alert ${msg.ok ? "ok" : "error"}`} role="status">{msg.text}</div>}
    </div>
  );
}
