import type { ReactNode } from "react";
import {
  CalendarDays,
  CreditCard,
  Laptop,
  MonitorSmartphone,
  Package,
  Smartphone,
  Star,
  Tablet,
  Users,
  type LucideIcon,
} from "lucide-react";
import { LandingSuppliesPreview } from "@/components/landing/landing-supplies-preview";
import { Badge } from "@/components/ui/badge";

export function LandingTools() {
  return (
    <section aria-labelledby="herramientas-titulo" className="border-y border-blue-100/70 bg-linear-to-b from-blue-50/70 to-white px-5 py-16 sm:px-8 lg:py-24">
      <div className="mx-auto max-w-6xl">
        <h2 id="herramientas-titulo" className="text-3xl font-normal leading-tight tracking-tight text-black sm:text-4xl">
          Herramientas que sí ayudan
        </h2>
        <p className="mt-3 max-w-xl text-base leading-7 text-slate-600 sm:text-lg">
          Calcula cuánto te deja cada feria, registra el costo de tus empaques y organiza el trabajo de tu equipo.
        </p>

        <div className="mt-9 grid gap-4 sm:grid-cols-2 lg:mt-11 lg:grid-cols-3 lg:gap-5">
          <ToolCard title="Eventos" icon={CalendarDays} description="Reúne las ventas y los gastos de una feria para saber cuánto ganaste.">
            <EventPreview />
          </ToolCard>

          <ToolCard title="Fidelización" icon={Star} description="Crea niveles de puntos para recompensar a tus clientes frecuentes.">
            <LoyaltyPreview />
          </ToolCard>

          <ToolCard title="Suministros" icon={Package} description="Incluye empaques, etiquetas y otros insumos en el costo de cada venta.">
            <LandingSuppliesPreview />
          </ToolCard>

          <ToolCard title="Tarjetas de crédito" icon={CreditCard} description="Consulta el saldo, los movimientos y las fechas de pago de tus tarjetas.">
            <CreditCardPreview />
          </ToolCard>

          <ToolCard title="Equipo y roles" icon={Users} description="Invita a tu equipo y define lo que puede hacer cada integrante.">
            <RolesPreview />
          </ToolCard>

          <ToolCard title="Multiplataforma" icon={MonitorSmartphone} description="Accede a tu negocio desde el navegador del dispositivo que tengas a mano.">
            <DevicePreview />
          </ToolCard>
        </div>
      </div>
    </section>
  );
}

function ToolCard({ title, description, icon: Icon, children }: {
  title: string;
  description: string;
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <article className="flex min-w-0 flex-col rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-landing-blue">
          <Icon aria-hidden="true" className="size-5" />
        </span>
        <h3 className="text-lg font-semibold leading-tight text-slate-950">{title}</h3>
      </div>
      <p className="mt-3 text-base leading-6 text-slate-600 sm:min-h-12">{description}</p>
      <div className="mt-5 flex flex-1 flex-col justify-center rounded-lg border border-border bg-muted/30 p-3">
        {children}
      </div>
    </article>
  );
}

function EventPreview() {
  return (
    <>
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-1.5">
        <p className="text-sm font-semibold text-foreground">Feria de emprendedores</p>
        <Badge variant="outline" className="border-green-200 bg-green-100 text-green-700">Completado</Badge>
      </div>
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <div className="min-w-0 rounded-lg bg-white px-2.5 py-2">
          <dt className="text-xs text-slate-600">Ventas</dt>
          <dd className="mt-0.5 font-semibold tabular-nums text-slate-900">L 9,107.00</dd>
        </div>
        <div className="min-w-0 rounded-lg bg-white px-2.5 py-2">
          <dt className="text-xs text-slate-600">Costos y gastos</dt>
          <dd className="mt-0.5 font-semibold tabular-nums text-slate-900">L 4,363.84</dd>
        </div>
        <div className="col-span-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-lg bg-emerald-50 px-2.5 py-2 text-emerald-800">
          <dt>Ganancia neta</dt>
          <dd className="font-semibold tabular-nums">L 4,743.16</dd>
        </div>
      </dl>
    </>
  );
}

const tiers = [
  { name: "Principiante", threshold: "Desde 0 pts.", className: "bg-amber-100 text-amber-800" },
  { name: "Fan", threshold: "Desde 500 pts.", className: "bg-slate-200 text-slate-800" },
  { name: "Clave", threshold: "Desde 2,000 pts.", className: "bg-blue-100 text-blue-800" },
];

function LoyaltyPreview() {
  return (
    <ul role="list" className="space-y-1.5">
      {tiers.map((tier) => (
        <li key={tier.name} className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1 rounded-lg bg-white px-2.5 py-1.5">
          <Badge variant="secondary" className={tier.className}>{tier.name}</Badge>
          <span className="text-sm tabular-nums text-slate-600">{tier.threshold}</span>
        </li>
      ))}
    </ul>
  );
}

function CreditCardPreview() {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <p className="text-sm font-semibold text-foreground">Visa</p>
          <Badge variant="outline" className="font-mono">···· 2357</Badge>
        </div>
        <p className="mt-1 text-xs text-slate-600">Pago el día 10</p>
      </div>
      <div className="rounded-lg bg-red-50 px-2.5 py-2">
        <p className="text-xs text-red-800">Saldo pendiente</p>
        <p className="mt-0.5 text-sm font-semibold tabular-nums text-red-800">L 2,672.30</p>
      </div>
    </div>
  );
}

function RolesPreview() {
  return (
    <dl className="grid gap-1.5 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 rounded-lg bg-white px-2.5 py-2">
        <dt className="font-semibold text-slate-900">Ventas</dt>
        <dd className="text-slate-600">Registrar ventas</dd>
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 rounded-lg bg-white px-2.5 py-2">
        <dt className="font-semibold text-slate-900">Inventario</dt>
        <dd className="text-slate-600">Consultar stock</dd>
      </div>
    </dl>
  );
}

const devices = [
  { label: "Teléfono", icon: Smartphone },
  { label: "Tablet", icon: Tablet },
  { label: "Computadora", icon: Laptop },
];

function DevicePreview() {
  return (
    <ul role="list" className="flex flex-wrap gap-1.5">
      {devices.map(({ label, icon: Icon }) => (
        <li key={label} className="flex flex-1 flex-col items-center justify-center gap-1.5 rounded-lg bg-white px-1.5 py-2.5 text-center text-xs font-medium text-slate-700">
          <Icon aria-hidden="true" className="size-5 text-landing-blue" />
          {label}
        </li>
      ))}
    </ul>
  );
}
