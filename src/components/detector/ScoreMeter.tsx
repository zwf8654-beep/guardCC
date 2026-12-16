import { useId, type ReactNode } from 'react';

export function ScoreMeter({ value, label, pending, summary, maximum, normalized = false, hasUnresolved = false }: { value: number | null; label: ReactNode; pending: string; summary?: string; maximum: number; normalized?: boolean; hasUnresolved?: boolean }) {
  const labelId = useId();
  const percentage = value === null ? null : Math.max(0, Math.min(100, value * 100 / Math.max(1, maximum)));
  const rawDisplay = percentage === null ? null : Math.round(percentage);
  // 防四舍五入虚报满分：存在任何未验证/未通过项或得分低于满分时，最高显示 99。
  const normalizedDisplay = rawDisplay === null ? null : (hasUnresolved || (value !== null && value < maximum)) ? Math.min(99, rawDisplay) : rawDisplay;
  const tone = percentage === null ? 'pending' : percentage >= 85 ? 'ok' : percentage >= 60 ? 'warn' : 'danger';
  const rawWeightTitle = normalized && value !== null ? `${value} / ${maximum}` : undefined;
  return <div className="workspace-meter" data-normalized={normalized || undefined} data-tone={tone} data-severity={value === null ? 'pending' : (value === maximum && !hasUnresolved) ? 'clear' : value > 0 ? 'partial' : 'low'}>
    <div className="workspace-meter__label" title={rawWeightTitle}><span id={labelId}>{label}</span><strong>{normalized ? normalizedDisplay ?? '—' : value ?? '—'}<small>{value === null ? pending : ` / ${normalized ? 100 : maximum}`}</small></strong></div>
    {value === null ? <div className="workspace-meter__track" aria-label={pending} /> : <div className="workspace-meter__track" role="meter" aria-labelledby={labelId} aria-valuemin={0} aria-valuemax={Math.max(1, maximum)} aria-valuenow={value} aria-valuetext={summary ? `${value} / ${maximum} · ${summary}` : undefined}><span aria-hidden="true" style={{ left: normalized ? 0 : `clamp(4px, ${percentage}%, calc(100% - 4px))`, width: normalized ? `${percentage}%` : undefined }} /></div>}
    {summary && <p className="workspace-meter-summary">{summary}</p>}
  </div>;
}
