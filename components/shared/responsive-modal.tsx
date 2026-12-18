// components/shared/responsive-modal.tsx
"use client";

import * as React from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useSheetDrag } from "@/hooks/use-sheet-drag";
import { cn } from "@/lib/utils";

type ModalWidth = "sm" | "md" | "wide" | "xl" | "2xl";
type ModalHeight = "default" | "tall" | "compact";

// Estas clases se escriben literalmente (no se interpolan) para que Tailwind
// las detecte al escanear este archivo, sin importar qué variante se use en runtime.
const WIDTH_CLASSES: Record<ModalWidth, string> = {
  sm: "sm:max-w-sm",
  md: "sm:max-w-md",
  wide: "sm:max-w-md lg:max-w-xl xl:max-w-xl",
  xl: "sm:max-w-xl",
  "2xl": "sm:max-w-lg lg:max-w-2xl",
};

const HEIGHT_CLASSES: Record<ModalHeight, string> = {
  default: "max-h-[92dvh] sm:max-h-[88vh]",
  tall: "max-h-[92dvh] sm:max-h-[90vh]",
  compact: "max-h-[80dvh] sm:max-h-[80vh]",
};

// La modal se comporta como bottom sheet por debajo de este ancho (breakpoint sm)
const SHEET_MEDIA_QUERY = "(width < 40rem)";

type ResponsiveModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger?: React.ReactElement;
  /** Título simple (junto con `icon`/`subtitle` opcionales). Ignorado si se pasa `header`. */
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ElementType;
  iconClassName?: string;
  titleClassName?: string;
  /** Reemplaza por completo el header por defecto (debe incluir su propio DialogTitle). */
  header?: React.ReactNode;
  /** Contenido fijo (no scrollea) entre el header y el body, p.ej. un resumen. */
  topContent?: React.ReactNode;
  children: React.ReactNode;
  /** Botones fijos al fondo de la modal. */
  footer?: React.ReactNode;
  /** Usa "form" cuando el body debe ser un <form> (p.ej. con react-hook-form). */
  as?: "div" | "form";
  formProps?: React.ComponentPropsWithoutRef<"form">;
  width?: ModalWidth;
  height?: ModalHeight;
  /** Si es false, permite cerrar al hacer click fuera (por defecto se previene). */
  preventOutsideClose?: boolean;
  showDragHandle?: boolean;
  /** Si es false, desactiva el arrastre desde el encabezado en móvil. */
  dragToClose?: boolean;
  bodyClassName?: string;
  contentClassName?: string;
};

export function ResponsiveModal({
  open,
  onOpenChange,
  trigger,
  title,
  subtitle,
  icon: Icon,
  iconClassName,
  titleClassName,
  header,
  topContent,
  children,
  footer,
  as = "div",
  formProps,
  width = "md",
  height = "default",
  preventOutsideClose = true,
  showDragHandle = true,
  dragToClose = true,
  bodyClassName,
  contentClassName,
}: ResponsiveModalProps) {
  // ── Teclado virtual (móvil) ─────────────────────────────────────────
  // La modal es un bottom sheet fixed a bottom:0 del viewport de layout.
  // Cuando el teclado aparece, el visualViewport se achica pero bottom:0
  // sigue anclado al fondo de la página completa — que ahora queda detrás
  // del teclado — y tapa la mitad de abajo de la modal (típicamente el
  // footer con los botones). El meta viewport (app/layout.tsx,
  // interactiveWidget: "resizes-content") ya resuelve esto en Chrome/Android;
  // este listener es el respaldo para navegadores que no lo soportan
  // (Safari/iOS en versiones viejas).
  const [keyboardFix, setKeyboardFix] = React.useState<{ bottom: number; maxHeight: number } | null>(null);
  const { sheetRef, expanded, preview, dragStyle, dragRegionProps } = useSheetDrag({
    open,
    onOpenChange,
    mediaQuery: SHEET_MEDIA_QUERY,
    enabled: dragToClose,
    maxHeight: keyboardFix?.maxHeight,
  });

  React.useEffect(() => {
    if (!open) return;
    const vv = window.visualViewport;
    if (!vv) return;

    const update = () => {
      if (!window.matchMedia(SHEET_MEDIA_QUERY).matches) { setKeyboardFix(null); return; }
      const inset = Math.round(window.innerHeight - vv.height - vv.offsetTop);
      if (inset <= 0) { setKeyboardFix(null); return; }
      setKeyboardFix({ bottom: inset, maxHeight: Math.round(vv.height) - 16 });
    };

    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      setKeyboardFix(null);
    };
  }, [open]);

  const bodyProps = {
    ...(as === "form" ? formProps : {}),
    className: cn("min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-4", bodyClassName),
    children,
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent
        ref={sheetRef}
        style={{ ...keyboardFix, ...dragStyle }}
        className={cn(
          "fixed bottom-0 left-0 right-0 top-auto translate-x-0 translate-y-[var(--responsive-modal-offset,0px)]",
          "w-full max-w-full rounded-t-xl rounded-b-none border-t border-x-0 border-b-0",
          HEIGHT_CLASSES[height],
          "flex flex-col overflow-visible p-0",
          "sm:bottom-auto sm:left-1/2 sm:right-auto sm:top-1/2",
          "sm:-translate-x-1/2 sm:-translate-y-1/2",
          "sm:w-full",
          WIDTH_CLASSES[width],
          "min-h-[50dvh] sm:min-h-0",
          "sm:rounded-xl sm:border",
          (expanded || preview?.height !== undefined) &&
            "max-sm:h-[var(--responsive-modal-height,calc(100dvh-8px))] max-sm:max-h-[calc(100dvh-8px)]",
          !preview && "max-sm:transition-[translate] max-sm:ease-out motion-reduce:transition-none",
          "data-[state=open]:animate-in data-[state=closed]:animate-out",
          "data-[state=open]:slide-in-from-bottom sm:data-[state=open]:slide-in-from-bottom-[48%]",
          "data-[state=closed]:slide-out-to-bottom sm:data-[state=closed]:slide-out-to-bottom-[48%]",
          "duration-300",
          contentClassName,
        )}
        onInteractOutside={preventOutsideClose ? (e) => e.preventDefault() : undefined}
        onEscapeKeyDown={(e) => {
          e.preventDefault();
          onOpenChange(false);
        }}
      >
        <div
          data-slot="responsive-modal-drag-region"
          className={cn("shrink-0", dragToClose && "max-sm:touch-none max-sm:cursor-grab max-sm:select-none max-sm:active:cursor-grabbing")}
          {...dragRegionProps}
        >
          {showDragHandle && (
            <div aria-hidden="true" className="flex justify-center pt-3 pb-1 sm:hidden">
              <div className="h-1 w-10 rounded-full bg-muted-foreground/30" />
            </div>
          )}

          {(header || title) && (
            <DialogHeader className="shrink-0 border-b px-5 pt-2 pb-3 sm:pt-5">
              {header ?? (
                <>
                  <DialogTitle className={cn("flex items-center gap-2 text-lg font-bold", titleClassName)}>
                    {Icon && <Icon className={cn("size-4 text-primary", iconClassName)} />}
                    {title}
                  </DialogTitle>
                  {subtitle && (
                    <p className="text-left text-xs text-muted-foreground">{subtitle}</p>
                  )}
                </>
              )}
            </DialogHeader>
          )}
        </div>

        <DialogDescription className="sr-only">
          {subtitle ?? (title ? `Opciones para ${title}` : "Contenido del diálogo")}
        </DialogDescription>

        {topContent}

        {React.createElement(as, bodyProps as any)}

        {footer && (
          <div  className="shrink-0 px-5 py-4 border-t bg-transparent xl:bg-transparent md:bg-transparent sm:bg-background flex gap-3">
            {footer}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
