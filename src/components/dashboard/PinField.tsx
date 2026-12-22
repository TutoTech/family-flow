/**
 * Champ de saisie du code PIN parental (4 chiffres) avec son message d'erreur.
 * Le message est une seule région role="alert", reliée au champ par aria-describedby ; le focus revient dans le
 * champ après un refus (le champ, désactivé pendant la vérification, l'avait perdu).
 */

import { useEffect, useId, useRef } from "react";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Label } from "@/components/ui/label";

interface Props {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onComplete?: (value: string) => void;
  disabled?: boolean;
  error?: string | null;
  autoFocus?: boolean;
}

export default function PinField({ label, value, onChange, onComplete, disabled, error, autoFocus }: Props) {
  const id = useId();
  const errorId = `${id}-erreur`;
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (error && !disabled) inputRef.current?.focus();
  }, [error, disabled]);
  return (
    <div className="flex w-full flex-col items-center gap-3">
      <Label htmlFor={id} className="text-sm">{label}</Label>
      <InputOTP
        ref={inputRef}
        id={id}
        maxLength={4}
        pattern="^[0-9]*$"
        inputMode="numeric"
        autoComplete="off"
        // Un PIN parental n'est pas proposé aux gestionnaires de mots de passe (et aucune sonde différée).
        pushPasswordManagerStrategy="none"
        autoFocus={autoFocus}
        value={value}
        onChange={onChange}
        onComplete={onComplete}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
      >
        <InputOTPGroup>
          {[0, 1, 2, 3].map((index) => <InputOTPSlot key={index} index={index} />)}
        </InputOTPGroup>
      </InputOTP>
      {error && (
        <p
          id={errorId}
          role="alert"
          className="w-full rounded-md border border-destructive/40 bg-destructive/10 p-3 text-center text-sm text-destructive dark:text-red-400"
        >
          {error}
        </p>
      )}
    </div>
  );
}
