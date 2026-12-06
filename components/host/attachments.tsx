"use client";

import { useRef, useState, type ClipboardEvent } from "react";
import { ImagePlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ImageRef } from "@/lib/types";

const MAX_PICTURES = 4;

/** Pictures waiting to be sent with the next message: pick, paste or drop them, then remove any you do not want. */
export function useAttachments() {
  const [images, setImages] = useState<ImageRef[]>([]);
  const [uploading, setUploading] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);

  async function add(files: File[]) {
    const pictures = files.filter((file) => file.type.startsWith("image/"));
    if (pictures.length === 0) return;
    setProblem(null);
    const room = MAX_PICTURES - images.length;
    if (room <= 0) return setProblem(`Attach at most ${MAX_PICTURES} pictures at a time.`);
    for (const file of pictures.slice(0, room)) {
      setUploading((n) => n + 1);
      try {
        const form = new FormData();
        form.append("file", file);
        const response = await fetch("/api/attachments", { method: "POST", body: form });
        const body = (await response.json().catch(() => ({}))) as { image?: ImageRef; error?: string };
        if (!response.ok || !body.image) throw new Error(body.error || "Could not attach that picture.");
        const image = body.image;
        setImages((list) => [...list, image]);
      } catch (error) {
        setProblem(error instanceof Error ? error.message : "Could not attach that picture.");
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (pictures.length > room) setProblem(`Attached ${room}. At most ${MAX_PICTURES} pictures go with one message.`);
  }

  return {
    images,
    uploading: uploading > 0,
    problem,
    add,
    remove: (id: string) => setImages((list) => list.filter((image) => image.id !== id)),
    clear: () => {
      setImages([]);
      setProblem(null);
    },
    /** For a text box's onPaste: takes pictures from the clipboard and leaves plain text alone. */
    onPaste: (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files || []).filter((file) => file.type.startsWith("image/"));
      if (files.length) {
        event.preventDefault();
        void add(files);
      }
    },
  };
}

export type Attachments = ReturnType<typeof useAttachments>;

/** The paperclip button that opens the picture chooser. */
export function AttachButton({ attach, disabled }: { attach: Attachments; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        multiple
        hidden
        onChange={(event) => {
          void attach.add(Array.from(event.target.files || []));
          event.target.value = "";
        }}
      />
      <Button
        type="button"
        variant="outline"
        size="icon"
        title="Attach a photo (you can also paste one)"
        aria-label="Attach a photo"
        disabled={disabled || attach.images.length >= MAX_PICTURES}
        onClick={() => input.current?.click()}
      >
        <ImagePlus className="size-4" />
      </Button>
    </>
  );
}

/** Thumbnails of what is about to be sent, each with a remove button. */
export function PendingPictures({ attach }: { attach: Attachments }) {
  if (!attach.images.length && !attach.uploading && !attach.problem) return null;
  return (
    <div className="space-y-1 border-t px-2 pt-2">
      <div className="flex flex-wrap gap-2">
        {attach.images.map((image) => (
          <div key={image.id} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/attachments?id=${image.id}`} alt={image.name} className="h-14 w-14 border object-cover" />
            <button
              type="button"
              aria-label={`Remove ${image.name}`}
              onClick={() => attach.remove(image.id)}
              className="absolute -top-1.5 -right-1.5 grid size-4 place-items-center border bg-background text-foreground hover:text-primary"
            >
              <X className="size-3" />
            </button>
          </div>
        ))}
        {attach.uploading && <p className="self-center text-[12px] text-muted-foreground">Adding…</p>}
      </div>
      {attach.problem && (
        <p role="alert" className="text-[12px] text-destructive">
          {attach.problem}
        </p>
      )}
    </div>
  );
}

/** Pictures shown inside a sent message. Click one to see it full size in a new tab. */
export function MessagePictures({ images }: { images?: ImageRef[] }) {
  if (!images?.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {images.map((image) => (
        <a key={image.id} href={`/api/attachments?id=${image.id}`} target="_blank" rel="noreferrer" title={image.name}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/attachments?id=${image.id}`} alt={image.name} className="max-h-40 max-w-full border object-contain" />
        </a>
      ))}
    </div>
  );
}
