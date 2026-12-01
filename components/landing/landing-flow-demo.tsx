"use client";

import { useId, useState, type ComponentProps, type ReactNode } from "react";
import { DollarSign, Eye, FileText, Hash, History, ImageIcon, PackagePlus, Upload, UserPlus, Wrench } from "lucide-react";
import { ResponsiveModal } from "@/components/shared/responsive-modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

type DemoKind = "inventory" | "customers";

export function LandingFlowDemo({ kind }: { kind: DemoKind }) {
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [isService, setIsService] = useState(false);
  const [completed, setCompleted] = useState(false);
  const isInventory = kind === "inventory";
  const Icon = isInventory ? PackagePlus : UserPlus;
  const entity = isInventory ? (isService ? "servicio" : "producto") : "cliente";

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      setIsService(false);
      setCompleted(false);
    }
    setOpen(nextOpen);
  }

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={handleOpenChange}
      trigger={
        <Button type="button" variant="outline" className="h-11 w-full cursor-pointer scroll-mt-24">
          <Eye aria-hidden="true" className="size-4 text-landing-blue" />
          {isInventory ? "Ver demo de inventario" : "Ver demo de clientes"}
        </Button>
      }
      title={"Nuevo " + entity}
      subtitle="Demostración. Puedes probar los campos con datos de ejemplo."
      icon={isInventory ? undefined : UserPlus}
      width="wide"
      as="form"
      formProps={{
        id: formId,
        onSubmit: (event) => {
          event.preventDefault();
          setCompleted(true);
        },
        onChange: () => setCompleted(false),
      }}
      bodyClassName={cn("overscroll-contain", isInventory && "space-y-5")}
      contentClassName="motion-reduce:animate-none"
      footer={
        <div className="min-w-0 flex-1 space-y-3">
          {completed && (
            <p role="status" className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
              Demostración completada. No se guardaron datos.
            </p>
          )}
          <div className="flex gap-3">
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} className="h-11 flex-1">
              Cancelar
            </Button>
            <Button type="submit" form={formId} className="h-11 min-w-0 flex-1 whitespace-normal leading-tight has-[>svg]:px-2">
              <Icon aria-hidden="true" className="size-4" />
              Crear {entity}
            </Button>
          </div>
        </div>
      }
    >
      {isInventory ? (
        <InventoryFields
          isService={isService}
          onToggleService={(checked) => {
            setIsService(checked);
            setCompleted(false);
          }}
        />
      ) : (
        <CustomerFields />
      )}
    </ResponsiveModal>
  );
}

function InventoryFields({ isService, onToggleService }: { isService: boolean; onToggleService: (checked: boolean) => void }) {
  const serviceId = useId();

  return (
    <>
      <div className={cn(
        "flex items-start justify-between gap-4 rounded-xl border p-4 transition-colors",
        isService ? "border-primary/30 bg-primary/5" : "border-border bg-muted/30",
      )}>
        <div className="flex items-start gap-3">
          <span className={cn(
            "mt-0.5 rounded-lg p-1.5",
            isService ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
          )}>
            <Wrench aria-hidden="true" className="size-4" />
          </span>
          <div className="space-y-0.5">
            <Label htmlFor={serviceId} className="text-sm font-medium leading-none">Es un servicio</Label>
            <p id={serviceId + "-hint"} className="text-xs leading-relaxed text-muted-foreground">
              Actívalo si vendes mantenimiento, consultoría o instalación. Los servicios no descuentan inventario.
            </p>
          </div>
        </div>
        <Switch id={serviceId} aria-describedby={serviceId + "-hint"} checked={isService} onCheckedChange={onToggleService} className="mt-0.5 shrink-0" />
      </div>

      <DemoImageInput />
      <DemoInput label="Nombre" icon={<FileText className="size-3.5" />} required placeholder={isService ? "Ej: Mantenimiento de equipo" : "Ej: Camiseta negra talla M"} />
      <DemoInput
        label="SKU"
        icon={<Hash className="size-3.5" />}
        className="font-mono"
        placeholder={isService ? "Ej: SERV-001" : "Ej: CAM-NEG-M"}
        hint="En HiKonta se asigna un SKU si dejas el campo vacío."
      />
      <DemoInput label="Precio de venta" icon={<DollarSign className="size-3.5" />} required currency type="number" step="0.01" min="0" placeholder="0.00" />
      <DemoTextarea label="Descripción" icon={<FileText className="size-3.5" />} placeholder={isService ? "Describe el servicio que ofrecés..." : "Describe el producto brevemente..."} />
      {isService && (
        <DemoInput label="Costo del servicio" icon={<DollarSign className="size-3.5" />} currency type="number" step="0.01" min="0" placeholder="0.00" />
      )}
    </>
  );
}

function CustomerFields() {
  return (
    <>
      <DemoInput label="Nombre" required />
      <div className="grid grid-cols-2 gap-3">
        <DemoInput label="Teléfono" type="tel" placeholder="+504 9999-9999" />
        <DemoInput label="Email" type="email" placeholder="correo@email.com" />
      </div>
      <DemoTextarea label="Notas" placeholder="Observaciones del cliente..." />
      <div className="space-y-3 rounded-xl border p-4">
        <div className="flex items-center gap-1.5">
          <History aria-hidden="true" className="size-3.5 text-muted-foreground" />
          <p className="text-sm font-medium">Historial previo</p>
          <span className="text-xs text-muted-foreground">opcional</span>
        </div>
        <p className="-mt-1 text-xs leading-relaxed text-muted-foreground">
          Si este cliente ya te compraba, puedes indicar cuánto lleva acumulado.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <DemoInput label="Órdenes previas" type="number" step="1" min="0" placeholder="0" hideOptional />
          <DemoInput label="Total comprado" currency type="number" step="0.01" min="0" placeholder="0.00" hideOptional />
        </div>
      </div>
    </>
  );
}

function DemoImageInput() {
  const [fileName, setFileName] = useState("");

  return (
    <label className="flex cursor-pointer flex-col gap-2">
      <span className="flex items-center gap-1.5 text-sm font-medium">
        <ImageIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
        Imagen <span className="text-xs font-normal text-muted-foreground">opcional</span>
      </span>
      <span className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-muted-foreground/20 bg-muted/20 p-4 text-center text-muted-foreground hover:border-primary/40 focus-within:ring-2 focus-within:ring-ring">
        <span className="grid size-10 place-items-center rounded-xl bg-muted">
          <Upload aria-hidden="true" className="size-5" />
        </span>
        <span className="max-w-full wrap-anywhere text-sm font-medium">{fileName || "Toca para elegir una imagen"}</span>
        <span className="text-xs">PNG, JPG o WebP</span>
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          onChange={(event) => setFileName(event.target.files?.[0]?.name ?? "")}
        />
      </span>
    </label>
  );
}

function DemoLabel({ htmlFor, label, icon, required, hideOptional }: {
  htmlFor: string;
  label: string;
  icon?: ReactNode;
  required?: boolean;
  hideOptional?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {icon && <span aria-hidden="true" className="text-muted-foreground">{icon}</span>}
      <Label htmlFor={htmlFor} className="text-sm font-medium">{label}</Label>
      {required && <span aria-hidden="true" className="text-xs text-destructive">*</span>}
      {!required && !hideOptional && <span className="text-xs text-muted-foreground">opcional</span>}
    </div>
  );
}

function DemoInput({ label, icon, currency, hint, hideOptional, className, ...props }: Pick<
  ComponentProps<typeof Input>, "required" | "type" | "placeholder" | "step" | "min" | "className"
> & {
  label: string;
  icon?: ReactNode;
  currency?: boolean;
  hint?: string;
  hideOptional?: boolean;
}) {
  const id = useId();

  return (
    <div className="min-w-0 space-y-1.5">
      <DemoLabel htmlFor={id} label={label} icon={icon} required={props.required} hideOptional={hideOptional} />
      <div className="relative">
        {currency && <span aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-medium text-muted-foreground">L</span>}
        <Input
          {...props}
          id={id}
          aria-describedby={hint ? id + "-hint" : undefined}
          className={cn("h-11 text-base", currency && "pl-8", className)}
        />
      </div>
      {hint && <p id={id + "-hint"} className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function DemoTextarea({ label, icon, placeholder }: { label: string; icon?: ReactNode; placeholder: string }) {
  const id = useId();

  return (
    <div className="space-y-1.5">
      <DemoLabel htmlFor={id} label={label} icon={icon} />
      <Textarea id={id} rows={2} placeholder={placeholder} className="resize-none text-base" />
    </div>
  );
}
