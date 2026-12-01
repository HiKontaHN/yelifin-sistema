"use client";

import { useRef, useState } from "react";
import { Minus, Plus, X } from "lucide-react";

const sampleSupplies = [
  { id: "stickers", name: "Stickers de regalo", unitCost: 0.09, quantity: 1 },
  { id: "bags", name: "Bolsas para envíos", unitCost: 3.78, quantity: 1 },
];

const controlClass = "grid size-11 shrink-0 cursor-pointer scroll-mt-24 place-items-center rounded-lg text-slate-700 hover:bg-slate-100 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-landing-blue disabled:cursor-default disabled:text-slate-400 disabled:hover:bg-transparent";

export function LandingSuppliesPreview() {
  const [supplies, setSupplies] = useState(sampleSupplies);
  const previewRef = useRef<HTMLDivElement>(null);
  const total = supplies.reduce((sum, item) => sum + item.unitCost * item.quantity, 0);

  const updateQuantity = (id: string, delta: number) => {
    setSupplies((items) =>
      items.map((item) => item.id === id ? { ...item, quantity: Math.max(1, item.quantity + delta) } : item),
    );
  };

  return (
    <div ref={previewRef} tabIndex={-1} aria-label="Ejemplo de costo de suministros" role="group" className="rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-landing-blue">
      {supplies.length > 0 ? (
        <ul role="list" className="space-y-1.5">
          {supplies.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1 rounded-lg bg-white p-1">
              <div className="min-w-0 flex-1 basis-24 pl-1.5">
                <p className="text-sm font-semibold leading-tight text-slate-900">{item.name}</p>
                <p className="mt-0.5 text-xs tabular-nums text-slate-600">L {item.unitCost.toFixed(2)} / unidad</p>
              </div>
              <div className="flex shrink-0 items-center">
                <button
                  type="button"
                  aria-label={"Restar una unidad de " + item.name}
                  disabled={item.quantity === 1}
                  onClick={() => updateQuantity(item.id, -1)}
                  className={controlClass}
                >
                  <Minus aria-hidden="true" className="size-4" />
                </button>
                <span className="min-w-5 text-center text-sm font-semibold tabular-nums text-slate-900">{item.quantity}</span>
                <button
                  type="button"
                  aria-label={"Sumar una unidad de " + item.name}
                  onClick={() => updateQuantity(item.id, 1)}
                  className={controlClass}
                >
                  <Plus aria-hidden="true" className="size-4" />
                </button>
                <button
                  type="button"
                  aria-label={"Quitar " + item.name}
                  onClick={() => {
                    previewRef.current?.focus({ preventScroll: true });
                    setSupplies((items) => items.filter((supply) => supply.id !== item.id));
                  }}
                  className={controlClass}
                >
                  <X aria-hidden="true" className="size-4" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <button
          type="button"
          onClick={() => {
            previewRef.current?.focus({ preventScroll: true });
            setSupplies(sampleSupplies);
          }}
          className="min-h-11 cursor-pointer rounded-lg px-2.5 text-sm font-semibold text-blue-700 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-landing-blue"
        >
          Reiniciar ejemplo
        </button>
      )}
      <output className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-lg bg-orange-100 px-2.5 py-2 text-sm text-orange-900">
        <span>Costo de suministros</span>
        <span className="font-semibold tabular-nums">L {total.toFixed(2)}</span>
      </output>
    </div>
  );
}
