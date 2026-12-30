"use client";

import { useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { FileVideo, Loader2, Plus, UploadCloud } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { refreshMe } from "@/hooks/use-me";
import { ApiError, uploadFile } from "@/lib/api";
import { LANGUAGES } from "@creatorsync/core/languages";
import { DEFAULT_TEMPLATE } from "@creatorsync/core/templates";
import { cn } from "@/lib/utils";
import { TemplatePicker } from "./template-picker";

const AUTO = "auto";
// The platform's main languages first. Detection often takes Punjabi for Hindi, so it can be chosen.
const FIRST = ["ur", "en", "ps", "pa"];
const SPOKEN = [...FIRST.map((code) => LANGUAGES.find((l) => l.code === code)!), ...LANGUAGES.filter((l) => !FIRST.includes(l.code)).sort((a, b) => a.name.localeCompare(b.name))];

interface NewProjectDialogProps {
  base?: "/studio" | "/clipper";
  label?: string;
  /** Template to start with. */
  template?: string;
  /** What opens the dialog; a button by default. */
  children?: ReactNode;
}

/** Uploads a video, then opens it in `base` (the editor, or the Clipper). */
export function NewProjectDialog({ base = "/studio", label = "New project", template: initialTemplate = DEFAULT_TEMPLATE.id, children }: NewProjectDialogProps) {
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const abort = useRef<AbortController | null>(null);
  const [template, setTemplate] = useState(initialTemplate);
  const [language, setLanguage] = useState(AUTO);
  const router = useRouter();

  const start = async () => {
    if (!file) return;
    abort.current = new AbortController();
    setProgress(0);
    try {
      const projectId = await uploadFile(file, setProgress, { signal: abort.current.signal, template: base === "/studio" ? template : undefined, language: language === AUTO ? undefined : language });
      refreshMe();
      toast.success("Upload complete", { description: "Transcribing and finding clips. This page updates as each step finishes." });
      router.push(`${base}/${projectId}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 402) {
        toast.error("Not enough upload minutes", {
          description: e.message,
          action: { label: "See plans", onClick: () => router.push("/billing") },
        });
      } else if (!abort.current.signal.aborted) {
        toast.error("Upload failed", { description: (e as Error).message });
      }
      setProgress(null);
    }
  };

  return (
    <Dialog
      onOpenChange={(open) => {
        if (open) return;
        abort.current?.abort();
        setFile(null);
        setProgress(null);
      }}
    >
      <DialogTrigger asChild>
        {children ?? (
          <Button className="h-9 px-3.5">
            <Plus /> {label}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>Choose a video or sound file. We transcribe it, add captions and find the best moments.</DialogDescription>
        </DialogHeader>
        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const f = e.dataTransfer.files[0];
            if (f) setFile(f);
          }}
          className={cn(
            "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-8 text-center transition",
            dragging ? "border-primary bg-primary/10" : "hover:border-primary/50 hover:bg-muted/40",
          )}
        >
          {file ? (
            <>
              <FileVideo className="size-8 text-primary" />
              <span className="font-medium">{file.name}</span>
              <span className="text-xs text-muted-foreground">{(file.size / 1e6).toFixed(1)} MB</span>
            </>
          ) : (
            <>
              <UploadCloud className="size-8 text-muted-foreground" />
              <span className="font-medium">Drop a video here or click to browse</span>
              <span className="text-xs text-muted-foreground">MP4, MOV, AVI, MKV, WebM, MP3, WAV</span>
            </>
          )}
          <input
            type="file"
            disabled={progress !== null}
            accept="video/*,audio/*,.mkv,.avi"
            className="sr-only"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </label>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="spoken-language" className="text-xs text-muted-foreground">
            Language spoken
          </Label>
          <Select value={language} onValueChange={setLanguage} disabled={progress !== null}>
            <SelectTrigger id="spoken-language" className="w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={AUTO}>Detect it for me</SelectItem>
              {SPOKEN.map((l) => (
                <SelectItem key={l.code} value={l.code}>
                  {l.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {base === "/studio" && (
          <fieldset disabled={progress !== null}>
            <legend className="mb-2 text-xs font-medium text-muted-foreground">Start from</legend>
            <TemplatePicker value={template} onChange={setTemplate} />
          </fieldset>
        )}
        {progress !== null && (
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>{progress < 1 ? "Uploading…" : "Finishing upload…"}</span>
              <span className="font-mono tabular-nums">{Math.floor(progress * 100)}%</span>
            </div>
            <Progress value={progress * 100} className="h-1.5" />
          </div>
        )}
        <DialogFooter>
          <Button disabled={!file || progress !== null} onClick={start}>
            {progress !== null && <Loader2 className="animate-spin" />} Upload and start
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
