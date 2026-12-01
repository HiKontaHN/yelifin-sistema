import Link from "next/link";
import { PackagePlus, Receipt, UserPlus } from "lucide-react";
import { LandingFlowDemo } from "@/components/landing/landing-flow-demo";
import { Badge } from "@/components/ui/badge";

const steps = [
  {
    title: "Agrega tu inventario",
    description: "Agrega productos y servicios con sus precios y consulta cuántas unidades tienes disponibles.",
    icon: PackagePlus,
    previewClass: "from-landing-blue/20 to-blue-50",
    example: {
      title: "Nuevo producto",
      fields: [
        { label: "Nombre", value: "Camiseta negra" },
        { label: "Precio de venta", value: "L 350.00" },
      ],
    },
    action: <LandingFlowDemo kind="inventory" />,
  },
  {
    title: "Registra a tus clientes",
    description: "Guarda sus datos para llevar un historial o vende como consumidor final.",
    icon: UserPlus,
    previewClass: "from-landing-violet/25 to-purple-50",
    example: {
      title: "Nuevo cliente",
      fields: [
        { label: "Nombre", value: "Andrea López" },
        { label: "Teléfono", value: "+504 9999-9999" },
      ],
    },
    action: <LandingFlowDemo kind="customers" />,
  },
  {
    title: "Completa tu primera venta",
    description: "Al registrar una venta, HiKonta descuenta las unidades vendidas y te muestra si el pago quedó pendiente.",
    icon: Receipt,
    previewClass: "from-landing-lime/25 to-lime-50",
    example: {
      title: "Venta #001",
      status: "Completada",
      fields: [
        { label: "Productos vendidos", value: "Camiseta negra · 1 unidad" },
        { label: "Total de venta", value: "L 350.00" },
      ],
    },
    action: (
      <Link
        href="/register"
        className="inline-flex min-h-11 w-full scroll-mt-24 items-center justify-center rounded-xl bg-landing-lime px-4 py-2 text-center text-sm font-bold text-slate-950 transition-colors hover:bg-landing-lime-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-landing-blue motion-reduce:transition-none"
      >
        Empieza gratis
      </Link>
    ),
  },
];

export function LandingFlow() {
  return (
    <section id="como-funciona" aria-labelledby="como-funciona-titulo" className="scroll-mt-24 bg-white px-5 py-16 sm:px-8 lg:py-24">
      <div className="mx-auto max-w-6xl">
        <div className="mx-auto max-w-xl text-center">
          <h2 id="como-funciona-titulo" className="text-3xl font-normal leading-tight tracking-tight text-black sm:text-4xl">
            ¿Cómo funciona HiKonta?
          </h2>
          <p className="mt-3 text-base leading-7 text-slate-600 sm:text-lg">
            Del inventario a tu primera venta, en tres pasos.
          </p>
        </div>

        <ol role="list" className="mt-9 grid gap-4 md:grid-cols-3 lg:mt-11 lg:gap-6">
          {steps.map(({ title, description, icon: Icon, previewClass, example, action }, index) => (
            <li key={title} className="flex min-w-0 flex-col rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:p-5">
              <div aria-hidden="true" className={"flex items-center justify-center rounded-lg bg-linear-to-br p-3 lg:p-4 " + previewClass}>
                <div className="w-full min-w-0 max-w-64 rounded-xl border border-border bg-background text-foreground shadow-sm">
                  <div className="flex min-w-0 items-center gap-1.5 border-b px-3 py-2.5 text-sm font-semibold">
                    <Icon className="size-4 shrink-0 text-primary" />
                    {example.title}
                  </div>
                  <dl className="space-y-2 px-3 py-2.5">
                    {example.fields.map(({ label, value }) => (
                      <div key={label} className="space-y-1">
                        <dt className="text-xs font-medium">{label}</dt>
                        <dd className="flex flex-wrap items-center justify-between gap-x-1 rounded-xl border border-input px-2 py-1 text-xs text-muted-foreground shadow-xs">
                          {value}
                          {example.status && label === "Total de venta" && (
                            <Badge variant="outline" className="border-green-200 bg-green-100 px-1.5 py-0 text-[10px] text-green-700">
                              {example.status}
                            </Badge>
                          )}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </div>

              <div className="mt-5 flex items-center gap-2.5">
                <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-slate-950 text-xs font-bold tabular-nums text-white">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <h3 className="text-lg font-semibold leading-tight text-slate-950 lg:text-xl">{title}</h3>
              </div>
              <p className="mt-2.5 flex-1 text-base leading-6 text-slate-600">{description}</p>
              <div className="mt-5">{action}</div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
