import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import type { ComponentType, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import { Minus, Plus, X } from "lucide-react";
import type { LucideProps } from "lucide-react";
import { glyph, poiStyles } from "./domain/poi.ts";
import type { PoiCategory } from "./domain/poi.ts";

export type IconType = ComponentType<LucideProps>;

/** Lucide icon (ISC licence) with the design-system size; decorative unless `label` is given. */
export function Icon({ icon: Glyph, label, size }: { icon: IconType; label?: string; size?: number }) {
  return <Glyph className="icon" aria-hidden={label ? undefined : true} aria-label={label} role={label ? "img" : undefined}
    {...(size && { width: size, height: size })} />;
}

export function PageHeading({ title, detail, action }: { title: string; detail?: string; action?: ReactNode }) {
  return <div className="page-heading">
    <div className="row"><h1>{title}</h1><span className="spacer" />{action}</div>
    {detail && <p>{detail}</p>}
  </div>;
}

export function SectionTitle({ children, icon }: { children: ReactNode; icon?: IconType }) {
  return <h2 className="section-title">{icon && <Icon icon={icon} />}{children}</h2>;
}

export function Panel({ title, children, className = "" }: { title?: string; children: ReactNode; className?: string }) {
  return <section className={`panel ${className}`}>
    {title && <h2>{title}</h2>}
    {children}
  </section>;
}

export function Field({ label, hint, missing, ...input }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; missing?: boolean }) {
  return <label className="field" data-missing={missing ? "true" : undefined}>
    <span>{label}</span>
    <input {...input} />
    {hint && <small>{hint}</small>}
  </label>;
}

export function SelectField({ label, children, missing, ...select }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; missing?: boolean }) {
  return <label className="field" data-missing={missing ? "true" : undefined}>
    <span>{label}</span>
    <select {...select}>{children}</select>
  </label>;
}

/** Number input with large − / + buttons. Empty text means "not entered". */
export function Stepper({ label, value, onChange, step = 1, min = 0, max, unit, hint, missing, decrease, increase }: {
  label: string; value: string; onChange: (next: string) => void; step?: number; min?: number; max?: number;
  unit?: string; hint?: string; missing?: boolean; decrease: string; increase: string;
}) {
  const id = useId();
  const current = value.trim() === "" ? null : Number(value);
  const bump = (delta: number) => {
    const base = current === null || !Number.isFinite(current) ? (delta > 0 ? min : min) : current;
    let next = Math.round((base + delta) * 1000) / 1000;
    if (next < min) next = min;
    if (max !== undefined && next > max) next = max;
    onChange(String(next));
  };
  return <div className="stepper" data-missing={missing ? "true" : undefined}>
    <span id={`${id}-label`}>{label}{unit && <> · {unit}</>}</span>
    <div className="stepper-control">
      <button type="button" aria-label={`${decrease}: ${label}`} onClick={() => bump(-step)} disabled={current !== null && current <= min}>
        <Icon icon={Minus} />
      </button>
      <input aria-labelledby={`${id}-label`} type="number" inputMode="decimal" min={min} max={max} step="any" value={value}
        onChange={event => onChange(event.target.value)} />
      <button type="button" aria-label={`${increase}: ${label}`} onClick={() => bump(step)} disabled={max !== undefined && current !== null && current >= max}>
        <Icon icon={Plus} />
      </button>
    </div>
    {hint && <small>{hint}</small>}
  </div>;
}

export function Segmented<T extends string>({ label, options, value, onChange, disabled }: {
  label: string; options: readonly { value: T; label: string }[]; value: T; onChange: (next: T) => void; disabled?: boolean;
}) {
  return <div className="segmented" role="group" aria-label={label}>
    {options.map(option => <button type="button" key={option.value} aria-pressed={value === option.value} disabled={disabled}
      onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>;
}

export function Notice({ children, error = false, warn = false }: { children: ReactNode; error?: boolean; warn?: boolean }) {
  return <p className={error ? "notice notice-error" : warn ? "notice notice-warn" : "notice"} role={error ? "alert" : "status"}>{children}</p>;
}

export function DataList({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="data-list">{rows.map(([label, value]) => <div key={label}>
    <dt>{label}</dt><dd>{value}</dd>
  </div>)}</dl>;
}

export function RecordContent({ value }: { value: unknown }) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string" || typeof value === "number") return <p className="record-text">{value}</p>;
  return <pre className="record-json">{JSON.stringify(value, null, 2)}</pre>;
}

export type ItemKind = "hazard" | "preparation" | "ok" | "unknown" | "action";

export function Item({ kind, icon, title, children, meta, data }: {
  kind: ItemKind; icon: IconType; title: ReactNode; children?: ReactNode; meta?: ReactNode;
  data?: Record<`data-${string}`, string>;
}) {
  return <li className="item" data-kind={kind} {...data}>
    <span className="item-icon"><Icon icon={icon} /></span>
    <div>
      <strong>{title}</strong>
      {children}
      {meta && <div className="item-meta">{meta}</div>}
    </div>
  </li>;
}

export function Tag({ children, tone }: { children: ReactNode; tone?: "inferred" | "unknown" | "observed" | "danger" }) {
  return <span className={`tag${tone ? ` tag-${tone}` : ""}`}>{children}</span>;
}

export function Progress({ label }: { label: string }) {
  return <div className="progress" role="progressbar" aria-label={label}><span /></div>;
}

export function EmptyState({ icon, title, children }: { icon: IconType; title: string; children?: ReactNode }) {
  return <div className="empty-state">
    <span className="empty-icon"><Icon icon={icon} size={32} /></span>
    <h2>{title}</h2>
    {children}
  </div>;
}

/** Bottom sheet dialog. Escape and the backdrop close it; focus moves into it on open. */
export function Sheet({ title, onClose, children, closeLabel, head }: {
  title: string; onClose: () => void; children: ReactNode; closeLabel: string; head?: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>("input, button:not([data-close])")?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    // The sheet lives outside its page, so leaving the page (Android back) has to close it.
    window.addEventListener("hashchange", onClose);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("hashchange", onClose);
      previous?.focus?.();
    };
  }, [onClose]);
  // Rendered into the body: inside <main> (an isolated stacking context) the bars would paint over it.
  return createPortal(<div className="sheet-backdrop" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="sheet" role="dialog" aria-modal="true" aria-label={title} ref={panel}>
      <div className="sheet-grip" aria-hidden="true" />
      <div className="sheet-head">
        <h2>{title}</h2>
        <button type="button" className="icon-button" data-close onClick={onClose} aria-label={closeLabel}><Icon icon={X} /></button>
      </div>
      {head}
      <div className="sheet-body">{children}</div>
    </div>
  </div>, document.body);
}

/** The Remiel mark, drawn inline so it needs no asset path. "tile" is the app icon as it appears on the
 *  home screen; "glyph" is the wings alone in the current text colour, for placing on a coloured bar. */
export function AppMark({ size = 24, variant = "tile" }: { size?: number; variant?: "tile" | "glyph" }) {
  const glyph = variant === "glyph";
  return <svg className={glyph ? "app-glyph" : "app-mark"} width={size} height={size}
    viewBox={glyph ? "22 26 116 116" : "0 0 160 160"} aria-hidden="true">
    {!glyph && <rect width="160" height="160" rx="30" fill="#12191c" />}
    <g fill={glyph ? "currentColor" : "#e7e4db"}>
      <path d="M24 35 L72 58 L72 83 L36 64 Z" /><path d="M136 35 L88 58 L88 83 L124 64 Z" />
      <path d="M39 77 L72 94 L72 115 L50 100 Z" /><path d="M121 77 L88 94 L88 115 L110 100 Z" />
      <path d="M80 36 L90 51 L80 66 L70 51 Z" /><path d="M80 84 L87 121 L80 133 L73 121 Z" />
    </g>
  </svg>;
}

/** Map marker glyph on its category colour (Maki / Temaki, CC0). */
export function PoiBadge({ category, small }: { category: PoiCategory; small?: boolean }) {
  return <span className="poi-badge" aria-hidden="true" style={{ background: poiStyles[category].color, ...(small && { width: 28, height: 28, borderRadius: 8 }) }}
    dangerouslySetInnerHTML={{ __html: glyph(category) }} />;
}
