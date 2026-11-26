import { useEffect, useState } from 'react';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { PonytailLevel } from '../../shared/model';

const LEVELS: { value: PonytailLevel; label: string; hint: string }[] = [
  { value: 'full', label: 'Full', hint: 'Smallest complete change (recommended)' },
  { value: 'lite', label: 'Lite', hint: 'Builds what you ask, names the smaller option' },
  { value: 'ultra', label: 'Ultra', hint: 'Also pushes back on parts you may not need' },
  { value: 'off', label: 'Off', hint: 'Skip ponytail for this agent' },
];

/** Whether the ponytail plugin is installed; the picker only shows when it is. */
export function useHasPonytail() {
  const [has, setHas] = useState(false);
  useEffect(() => void window.gargantua.hasPonytail().then(setHas, () => setHas(false)), []);
  return has;
}

/** Ponytail level picker (the plugin reads it as PONYTAIL_DEFAULT_MODE when the agent starts). */
export function PonytailSelect({ id, value, onChange, label = 'Ponytail' }: { id: string; value: PonytailLevel; onChange: (v: PonytailLevel) => void; label?: string }) {
  return (
    <div className="flex items-center gap-3 text-sm">
      <Label htmlFor={id} className="shrink-0">{label}</Label>
      <Select value={value} onValueChange={(v) => onChange(v as PonytailLevel)}>
        <SelectTrigger id={id} className="w-28"><SelectValue /></SelectTrigger>
        <SelectContent>
          {LEVELS.map((l) => <SelectItem key={l.value} value={l.value}>{l.label}</SelectItem>)}
        </SelectContent>
      </Select>
      <span className="text-xs text-muted-foreground">{LEVELS.find((l) => l.value === value)?.hint}</span>
    </div>
  );
}
