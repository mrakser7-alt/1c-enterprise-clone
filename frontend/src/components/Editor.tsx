import { useRef, useState, type ReactNode } from "react";
import { messageOf, type Context } from "../lib/ui";
import { Actions, Popup } from "./Common";

export function Editor({
  ctx,
  title,
  label,
  disabled,
  children,
  onSubmit,
  wide = false,
  danger = false,
}: {
  ctx: Context;
  title: string;
  label?: string;
  disabled?: boolean;
  children: ReactNode;
  onSubmit: (data: FormData) => Promise<void>;
  wide?: boolean;
  danger?: boolean;
}) {
  const [error, setError] = useState("");
  const alert = useRef<HTMLDivElement>(null);
  const close = () => ctx.open(null);
  return (
    <Popup title={title} close={close} disabled={ctx.busy} wide={wide}>
      <form
        className="editor"
        onSubmit={async (e) => {
          e.preventDefault();
          if (disabled || ctx.busy) return;
          setError("");
          try {
            await onSubmit(new FormData(e.currentTarget));
          } catch (err) {
            setError(messageOf(err));
            requestAnimationFrame(() => alert.current?.scrollIntoView({ block: "nearest" }));
          }
        }}
      >
        <div className="dialog-body">
          {children}
          {error && (
            <div className="alert" role="alert" ref={alert}>
              {error}
            </div>
          )}
        </div>
        <Actions label={label} disabled={disabled} busy={ctx.busy} close={close} danger={danger} />
      </form>
    </Popup>
  );
}
