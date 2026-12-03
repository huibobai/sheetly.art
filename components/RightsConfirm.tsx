"use client";

import { useId } from "react";
import { LegalTextLink } from "@/components/LegalTextLink";

export function RightsConfirm({
  checked,
  hintId,
  onChange,
}: {
  checked: boolean;
  hintId: string;
  onChange: (checked: boolean) => void;
}) {
  const inputId = useId();

  return (
    <div className="panel rights-confirm">
      <div className="rights-row">
        <input
          id={inputId}
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          aria-describedby={hintId}
        />
        <div className="rights-copy">
          <label htmlFor={inputId}>
            I own this photo or have permission to use it (and anyone in it is OK with it).
          </label>{" "}
          <LegalTextLink href="/terms" newTab>
            Terms
          </LegalTextLink>
        </div>
      </div>
      <p id={hintId} className="rights-note">
        {checked
          ? "AI styles are on for this tab."
          : "AI styles stay off until you tick this. We remember it for this tab only."}
      </p>
    </div>
  );
}
