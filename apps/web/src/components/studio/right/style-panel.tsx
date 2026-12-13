"use client";

import type { ReactNode } from "react";
import { AlignCenter, AlignLeft, AlignRight } from "lucide-react";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Button } from "@/components/ui/button";
import { CAPTION_LIBRARY } from "@creatorsync/core/captions/presets";
import { useEditor } from "@/lib/editor/context";
import type { CaptionAnimation, TextAlign } from "@creatorsync/core/types";

const ANIMATIONS: { value: CaptionAnimation; label: string }[] = [
  { value: "POP", label: "Pop" },
  { value: "BOUNCE", label: "Bounce" },
  { value: "KARAOKE_FILL", label: "Karaoke fill" },
  { value: "TYPEWRITER", label: "Typewriter" },
  { value: "FADE", label: "Fade" },
  { value: "NONE", label: "None" },
];
const WEIGHTS = [400, 500, 600, 700, 800, 900];
const DEFAULT_SHADOW = "0 4px 14px rgba(0,0,0,0.75)";

export function StylePanel() {
  const style = useEditor((s) => s.style);
  const fonts = useEditor((s) => s.fonts);
  const update = useEditor((s) => s.updateStyle);
  const setLeftTab = useEditor((s) => s.setLeftTab);

  return (
    <ScrollArea className="size-full">
      <div className="space-y-5 p-3">
        <Field label="Style">
          <div className="flex items-center gap-2">
            <div className="flex h-9 min-w-0 flex-1 items-center rounded-md border px-3 text-sm">
              <span className="truncate">{style.presetId ? style.name : "Custom"}</span>
            </div>
            <Button variant="outline" size="sm" className="h-9" onClick={() => setLeftTab("captions")}>
              Browse {CAPTION_LIBRARY.length}
            </Button>
          </div>
        </Field>

        <Section title="Text">
          <Field label="Font">
            <Select value={style.fontFamily} onValueChange={(fontFamily) => update({ fontFamily })}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {fonts.map((f) => (
                  <SelectItem key={f.id} value={f.id}>
                    <span style={{ fontFamily: f.css }}>{f.label}</span>
                    {f.custom && <span className="text-[10px] text-muted-foreground">uploaded</span>}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <RangeField label="Size" value={style.fontSizePx} min={24} max={140} step={1} unit="px" onChange={(fontSizePx) => update({ fontSizePx })} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Weight">
              <Select value={String(style.fontWeight)} onValueChange={(v) => update({ fontWeight: Number(v) })}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {WEIGHTS.map((w) => (
                    <SelectItem key={w} value={String(w)}>
                      {w}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Align">
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={style.align}
                onValueChange={(v) => v && update({ align: v as TextAlign })}
                className="w-full"
              >
                <ToggleGroupItem value="LEFT" aria-label="Align left" className="flex-1">
                  <AlignLeft />
                </ToggleGroupItem>
                <ToggleGroupItem value="CENTER" aria-label="Align centre" className="flex-1">
                  <AlignCenter />
                </ToggleGroupItem>
                <ToggleGroupItem value="RIGHT" aria-label="Align right" className="flex-1">
                  <AlignRight />
                </ToggleGroupItem>
              </ToggleGroup>
            </Field>
          </div>
          <RangeField label="Letter spacing" value={style.letterSpacing} min={-0.05} max={0.2} step={0.01} unit="em" onChange={(letterSpacing) => update({ letterSpacing })} />
          <RangeField label="Line height" value={style.lineHeight} min={0.8} max={1.8} step={0.05} onChange={(lineHeight) => update({ lineHeight })} />
          <SwitchField label="UPPERCASE" checked={style.uppercase} onChange={(uppercase) => update({ uppercase })} />
        </Section>

        <Section title="Layout">
          <RangeField label="Words per line" value={style.maxWordsPerLine} min={1} max={8} step={1} onChange={(maxWordsPerLine) => update({ maxWordsPerLine })} />
          <RangeField label="Lines" value={style.maxLines} min={1} max={3} step={1} onChange={(maxLines) => update({ maxLines })} />
          <RangeField
            label="Vertical position"
            value={Math.round(style.positionY * 100)}
            min={10}
            max={95}
            step={1}
            unit="%"
            onChange={(v) => update({ positionY: v / 100 })}
          />
        </Section>

        <Section title="Colours">
          <ColorField label="Text" value={style.textColor} onChange={(v) => v && update({ textColor: v })} />
          <ColorField label="Active word" value={style.activeWordColor} onChange={(v) => v && update({ activeWordColor: v })} />
          <ColorField label="Spoken words" value={style.pastWordColor} optional onChange={(pastWordColor) => update({ pastWordColor })} />
          <ColorField label="Highlight box" value={style.highlightBoxColor} optional onChange={(highlightBoxColor) => update({ highlightBoxColor })} />
          <ColorField label="Outline" value={style.strokeColor} optional onChange={(strokeColor) => update({ strokeColor })} />
          {style.strokeColor && (
            <RangeField label="Outline width" value={style.strokeWidthPx} min={0} max={16} step={0.5} unit="px" onChange={(strokeWidthPx) => update({ strokeWidthPx })} />
          )}
        </Section>

        <Section title="Motion & effects">
          <Field label="Word animation">
            <Select value={style.animation} onValueChange={(v) => update({ animation: v as CaptionAnimation })}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ANIMATIONS.map((a) => (
                  <SelectItem key={a.value} value={a.value}>
                    {a.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <SwitchField label="Drop shadow" checked={!!style.shadow} onChange={(on) => update({ shadow: on ? DEFAULT_SHADOW : null })} />
          <SwitchField label="Auto emoji on key words" checked={style.autoEmoji} onChange={(autoEmoji) => update({ autoEmoji })} />
        </Section>
      </div>
    </ScrollArea>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <Separator />
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
      {children}
    </section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}

function RangeField(props: { label: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (v: number) => void }) {
  const decimals = props.step < 1 ? String(props.step).split(".")[1].length : 0;
  return (
    <div className="space-y-2">
      <div className="flex justify-between text-xs">
        <span className="text-muted-foreground">{props.label}</span>
        <span className="font-mono tabular-nums">
          {props.value.toFixed(decimals)}
          {props.unit}
        </span>
      </div>
      <Slider min={props.min} max={props.max} step={props.step} value={[props.value]} onValueChange={([v]) => props.onChange(v)} aria-label={props.label} />
    </div>
  );
}

function SwitchField({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between text-xs">
      <span className="text-muted-foreground">{label}</span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </label>
  );
}

const HEX = /^#[0-9a-f]{6}$/i;

function ColorField({
  label,
  value,
  optional,
  onChange,
}: {
  label: string;
  value: string | null;
  optional?: boolean;
  onChange: (v: string | null) => void;
}) {
  const hex = value && HEX.test(value) ? value : "#ffffff";
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="flex-1 text-muted-foreground">{label}</span>
      {optional && (
        <Switch
          size="sm"
          checked={value !== null}
          onCheckedChange={(on) => onChange(on ? hex : null)}
          aria-label={`Enable ${label.toLowerCase()} colour`}
        />
      )}
      <input
        type="color"
        value={hex}
        disabled={value === null}
        onChange={(e) => onChange(e.target.value)}
        className="h-7 w-10 cursor-pointer rounded border bg-transparent p-0.5 disabled:cursor-not-allowed disabled:opacity-30"
        aria-label={`${label} colour`}
      />
    </div>
  );
}
