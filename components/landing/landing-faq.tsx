import Link from "next/link";
import { Mail } from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

const questions = [
  {
    id: "contabilidad",
    q: "¿Necesito saber de contabilidad para usar HiKonta?",
    a: "No. Puedes registrar tus ventas, gastos e inventario con el mismo lenguaje que usas en tu negocio.",
  },
  {
    id: "telefono",
    q: "¿Puedo usar HiKonta desde mi teléfono?",
    a: "Sí. Puedes acceder desde el navegador de tu teléfono, tablet o computadora.",
  },
  {
    id: "plan-gratis",
    q: "¿Puedo empezar gratis?",
    a: "Sí. Puedes empezar con el plan Gratis y cambiar de plan cuando tu negocio necesite más capacidad.",
  },
];

export function LandingFaq() {
  return (
    <section id="preguntas" aria-labelledby="preguntas-titulo" className="scroll-mt-24 bg-white px-5 py-16 sm:px-8 lg:py-24">
      <div className="mx-auto grid max-w-6xl gap-y-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-x-16">
        <h2 id="preguntas-titulo" className="max-w-sm text-3xl font-normal leading-tight tracking-tight text-black sm:text-4xl">
          Preguntas frecuentes
        </h2>

        <Accordion
          type="single"
          collapsible
          defaultValue={questions[0].id}
          className="grid min-w-0 gap-3 self-start lg:col-start-2 lg:row-[1/span_2]"
        >
          {questions.map(({ id, q, a }) => (
            <AccordionItem
              key={id}
              value={id}
              className="min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm last:border-b data-[state=open]:border-blue-200 data-[state=open]:bg-blue-50/65 motion-reduce:[&>[data-slot=accordion-content]]:animate-none"
            >
              <AccordionTrigger className="min-h-16 scroll-mt-24 cursor-pointer items-center rounded-xl px-4 py-3 text-base font-semibold leading-snug text-slate-950 transition-colors hover:bg-blue-50/75 hover:no-underline focus-visible:border-transparent focus-visible:ring-2 focus-visible:ring-landing-blue focus-visible:ring-inset motion-reduce:transition-none sm:px-5 sm:text-lg [&>svg]:size-5 [&>svg]:translate-y-0 [&>svg]:text-landing-blue motion-reduce:[&>svg]:transition-none">
                {q}
              </AccordionTrigger>
              <AccordionContent className="px-4 pb-4 text-base leading-7 text-slate-600 sm:px-5">
                <p className="max-w-[55ch]">{a}</p>
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>

        <div id="contacto" className="scroll-mt-24 rounded-xl border border-blue-100 bg-blue-50/60 p-4 shadow-sm sm:p-5 lg:col-start-1 lg:row-start-2 lg:self-start">
          <h3 className="flex items-center gap-2.5 text-lg font-semibold text-slate-950">
            <Mail aria-hidden="true" className="size-5 shrink-0 text-landing-blue" />
            ¿Te quedó alguna duda?
          </h3>
          <a
            href="mailto:hikonta.app@gmail.com"
            className="inline-flex min-h-11 max-w-full items-center rounded-md py-1 text-sm font-semibold break-all text-blue-700 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-landing-blue"
          >
            hikonta.app@gmail.com
          </a>
          <div className="mt-1">
            <Link
              href="/register"
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-blue-200 bg-white px-4 py-2 text-sm font-semibold text-slate-950 transition-colors hover:border-blue-300 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-landing-blue motion-reduce:transition-none"
            >
              Crear una cuenta gratis
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
