"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useEditor } from "@/lib/editor/context";
import type { RightTab } from "@/lib/editor/store";
import { ExportPanel } from "./right/export-panel";
import { Inspector } from "./right/inspector";
import { StylePanel } from "./right/style-panel";
import { TranscriptEditor } from "./right/transcript-editor";

export function RightPanel() {
  const tab = useEditor((s) => s.rightTab);
  const setTab = useEditor((s) => s.setRightTab);

  return (
    <Tabs value={tab} onValueChange={(v) => setTab(v as RightTab)} className="flex size-full flex-col gap-0">
      <div className="flex h-10 shrink-0 items-center border-b px-2">
        <TabsList className="w-full">
          <TabsTrigger value="edit">Edit</TabsTrigger>
          <TabsTrigger value="transcript">Transcript</TabsTrigger>
          <TabsTrigger value="style">Style</TabsTrigger>
          <TabsTrigger value="export">Export</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="edit" className="min-h-0 flex-1">
        <Inspector />
      </TabsContent>
      <TabsContent value="transcript" className="min-h-0 flex-1">
        <TranscriptEditor />
      </TabsContent>
      <TabsContent value="style" className="min-h-0 flex-1">
        <StylePanel />
      </TabsContent>
      <TabsContent value="export" className="min-h-0 flex-1">
        <ExportPanel />
      </TabsContent>
    </Tabs>
  );
}
