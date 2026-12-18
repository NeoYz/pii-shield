import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlaskConical, Plus, X } from 'lucide-react';
import { Button } from '../ui';
import { Input } from '../ui/input';

export interface PatternDraft {
  regex: string;
  score: string;
}

export function PatternEditor({
  patterns,
  onChange,
}: {
  patterns: PatternDraft[];
  onChange: (patterns: PatternDraft[]) => void;
}) {
  const { t } = useTranslation();
  const patch = (index: number, changes: Partial<PatternDraft>) =>
    onChange(
      patterns.map((pattern, i) =>
        i === index ? { ...pattern, ...changes } : pattern,
      ),
    );

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {t('Patterns')}
      </span>
      {patterns.map((pattern, index) => (
        <div className="flex items-center gap-2" key={index}>
          <Input
            className="flex-1 font-mono text-xs"
            value={pattern.regex}
            onChange={(event) => patch(index, { regex: event.target.value })}
            placeholder="\\bversion\\s+\\d+\\.\\d+\\b"
          />
          <Input
            className="w-[84px] shrink-0"
            type="number"
            min={0}
            max={1}
            step={0.05}
            value={pattern.score}
            onChange={(event) => patch(index, { score: event.target.value })}
            title="Score"
          />
          <Button
            type="button"
            variant="ghost"
            className="size-8 shrink-0 p-0"
            aria-label="Remove pattern"
            disabled={patterns.length === 1}
            onClick={() => onChange(patterns.filter((_, i) => i !== index))}
          >
            <X className="size-4" />
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="ghost"
        className="w-fit"
        icon={<Plus className="size-4" />}
        onClick={() => onChange([...patterns, { regex: '', score: '0.6' }])}
      >
        {t('Add pattern')}
      </Button>
    </div>
  );
}

export function PatternTester({ patterns }: { patterns: PatternDraft[] }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');

  const matches = useMemo(() => {
    if (!text) return [];
    return patterns.flatMap((pattern, index) => {
      if (!pattern.regex.trim()) return [];
      try {
        const regex = new RegExp(pattern.regex, 'gi');
        return [...text.matchAll(regex)].map((match) => ({
          pattern: index,
          value: match[0],
          invalid: false,
        }));
      } catch {
        return [
          {
            pattern: index,
            value: 'invalid regular expression',
            invalid: true,
          },
        ];
      }
    });
  }, [patterns, text]);

  return (
    <div className="flex flex-col gap-2.5 rounded-md border border-dashed border-border bg-background p-3.5">
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <FlaskConical className="size-3.5" /> {t('Test patterns')}
      </span>
      <Input
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={t('Paste a sample, e.g. Cisco IOS ... Version 15.2(2)E9')}
      />
      {text && (
        <div className="flex flex-wrap gap-1.5">
          {matches.length === 0 && (
            <span className="text-xs text-muted-foreground">
              {t('No matches.')}
            </span>
          )}
          {matches.map((match, index) => (
            <span
              key={index}
              className={
                match.invalid
                  ? 'inline-flex items-center gap-1 rounded-full border border-destructive/40 bg-destructive/10 px-2.5 py-0.5 font-mono text-xs text-destructive'
                  : 'inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-xs text-success-11'
              }
            >
              #{match.pattern + 1}: {match.value}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
