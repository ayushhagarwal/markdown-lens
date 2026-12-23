import { OCR_LANGUAGES, isOcrLanguage, type OcrLanguage } from "@/lib/ocr-languages";

export function OcrLanguageSelect({ id, value, onChange }: { id: string; value: OcrLanguage; onChange: (language: OcrLanguage) => void }) {
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium">Language in the document</label>
      <select
        id={id}
        value={value}
        aria-describedby={`${id}-hint`}
        onChange={(event) => {
          if (isOcrLanguage(event.target.value)) onChange(event.target.value);
        }}
        className="mt-1.5 block h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      >
        {OCR_LANGUAGES.map(({ code, label, nativeLabel }) => (
          <option key={code} value={code}>{label === nativeLabel ? label : `${label} · ${nativeLabel}`}</option>
        ))}
      </select>
      <p id={`${id}-hint`} className="mt-1.5 text-xs leading-5 text-muted-foreground">Language files download from this site the first time you use them.</p>
    </div>
  );
}
