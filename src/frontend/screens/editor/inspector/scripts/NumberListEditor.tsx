/** Edits numeric list items while retaining incomplete field drafts. */
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";

/** Render editable list rows with explicit insert and remove controls. */
export function NumberListEditor({
  items,
  readOnly,
  onChange,
}: {
  items: readonly number[];
  readOnly: boolean;
  onChange(items: readonly number[]): void;
}) {
  const { t } = useTranslation();
  return (
    <div className="redux-script-action-form">
      {items.map((item, index) => (
        <div key={index} className="redux-script-library-toolbar">
          <Input
            type="number"
            step="any"
            value={Number.isFinite(item) ? item : ""}
            disabled={readOnly}
            aria-label={t("workspace.scripts.studio.expression.arrayItem")}
            onChange={(event) => {
              const next = [...items];
              next[index] = event.currentTarget.valueAsNumber;
              onChange(next);
            }}
          />
          <IconButton
            icon="trash"
            variant="plain"
            size="small"
            disabled={readOnly}
            label={t("workspace.scripts.studio.expression.removeArrayItem")}
            onClick={() => onChange(items.filter((_, i) => i !== index))}
          />
        </div>
      ))}
      <Button
        size="sm"
        variant="plain"
        disabled={readOnly || items.length >= 256}
        onClick={() => onChange([...items, 0])}
      >
        {t("workspace.scripts.studio.expression.addArrayItem")}
      </Button>
    </div>
  );
}
