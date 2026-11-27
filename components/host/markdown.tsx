export function MiniMarkdown({ text }: { text: string }) {
  return (
    <div className="space-y-1.5 text-[13px] leading-5 text-foreground">
      {text.split("\n").map((line, index) => {
        if (line.startsWith("# ")) {
          return (
            <h3 key={index} className="font-heading text-base leading-snug">
              {line.slice(2)}
            </h3>
          );
        }
        if (line.startsWith("- ")) {
          return (
            <p key={index} className="pl-3">
              • {line.slice(2)}
            </p>
          );
        }
        if (!line.trim()) return <div key={index} className="h-1" />;
        return <p key={index}>{line}</p>;
      })}
    </div>
  );
}
