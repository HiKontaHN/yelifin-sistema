"use client";

import { Suspense, useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, CheckCircle2, WalletCards, Handshake } from "lucide-react";
import { RegisterForm } from "@/components/auth/register-form";
import { ForceLightMode } from "@/components/shared/force-light-mode";
import { HiKontaIcon } from "@/components/shared/hikonta-icon";
import { HiKontaTitle } from "@/components/shared/hikonta-title";
import { Button } from "@/components/ui/button";
import { LoadingScreen } from "@/hooks/ui/loading-screen";
import { useRedirectIfAuthenticated } from "@/hooks/use-redirect-if-authenticated";

export default function RegisterPage() {
  return (
    <>
      <ForceLightMode />
      <Suspense fallback={<LoadingScreen />}>
        <RegisterPageContent />
      </Suspense>
    </>
  );
}

// Código de invitación de una incubadora/partner (ver
// database/partners/04-invite-codes.sql) — ?ref=CODIGO en la URL que
// comparte el partner. Se canjea solo, dentro de /api/auth/register, al
// crear la cuenta; acá solo se valida para mostrarle al visitante quién lo
// está invitando antes de que llene el formulario.
function RegisterPageContent() {
  const { loading } = useRedirectIfAuthenticated();
  const searchParams = useSearchParams();
  const partnerCode = searchParams.get("ref")?.trim() || undefined;
  const [partnerName, setPartnerName] = useState<string | null>(null);

  useEffect(() => {
    if (!partnerCode) return;
    fetch(`/api/partners/invite-info?code=${encodeURIComponent(partnerCode)}`)
      .then((res) => res.json())
      .then((body) => setPartnerName(body?.data?.valid ? body.data.partnerName : null))
      .catch(() => setPartnerName(null));
  }, [partnerCode]);

  if (loading) {
    return <LoadingScreen />;
  }

  return (
    <main className="bg-white text-slate-950" style={{ colorScheme: "light" }}>
      <div className="grid min-h-dvh lg:grid-cols-[0.95fr_1.05fr]">
        <section className="px-4 pb-5 sm:px-8 lg:flex lg:items-center lg:justify-center lg:pt-5">
          <div className="mx-auto w-full max-w-lg">
            <header className="sticky top-0 z-30 -mx-4 mb-4 flex items-center gap-2 border-b border-slate-100 bg-white px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] sm:-mx-8 sm:px-8 lg:static lg:mx-0 lg:mb-3 lg:border-0 lg:p-0">
              <Button asChild variant="ghost" size="icon" className="size-11 rounded-full text-slate-900 lg:size-9">
                <Link href="/" aria-label="Volver al inicio">
                  <ArrowLeft className="size-5" />
                </Link>
              </Button>
              <Link href="/" className="flex min-h-11 items-center gap-2 lg:min-h-0" aria-label="HiKonta">
                <HiKontaIcon className="size-8 rounded-lg lg:shadow-lg lg:shadow-blue-500/30" />
                <HiKontaTitle className="h-5" />
              </Link>
            </header>

            <div className="mb-3 space-y-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h1 className="text-2xl font-normal leading-tight text-black lg:text-3xl">Crea tu cuenta</h1>
                <span className="hidden rounded-full bg-[#8cff00] px-3 py-1 text-xs font-bold text-black lg:inline-flex">
                  30 días gratis
                </span>
              </div>
              <p className="hidden text-sm leading-5 text-slate-600 lg:block">
                Empieza a ordenar tu emprendimiento con inventario, clientes, ventas y reportes en un solo lugar.
              </p>
            </div>

            {partnerName && (
              <div className="mb-3 flex items-center gap-2 rounded-xl border border-[#0068ff]/20 bg-[#0068ff]/5 px-3 py-2 text-sm text-slate-700">
                <Handshake className="size-4 shrink-0 text-[#0068ff]" />
                Te estás uniendo a través de <span className="font-bold">{partnerName}</span>
              </div>
            )}

            <RegisterForm partnerCode={partnerCode} googleRegistration={searchParams.get("google") === "1"} />

            <p className="mt-3 text-center text-sm text-slate-600">
              ¿Ya tienes una cuenta?{" "}
              <Link href="/login" className="font-bold text-[#0068ff] hover:underline">
                Inicia sesión
              </Link>
            </p>
          </div>
        </section>

        <AuthRegisterPanel />
      </div>
    </main>
  );
}

function AuthRegisterPanel() {
  return (
    <section className="relative hidden overflow-hidden lg:block">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_35%_45%_at_12%_72%,rgba(114,231,234,0.35)_0%,transparent_72%),radial-gradient(circle_at_86%_24%,rgba(95,177,255,0.34)_0%,transparent_30%),linear-gradient(153deg,#b7fbf2_0%,#99baff_28%,#c7d2ff_46%,#f7f8ff_72%,#ffffff_100%)]" />
      <div className="relative flex h-full flex-col justify-center px-12 py-10">
        <div className="max-w-xl">
          <h2 className="text-5xl font-normal leading-tight text-black">
            Bienvenido a <span className="rounded-md bg-[#0068ff] px-2 pb-1 text-white">HiKonta</span>
          </h2>
          <p className="mt-5 max-w-lg text-lg leading-8 text-slate-700">
            La herramienta para emprendedores que venden por redes sociales y quieren menos desorden, menos errores y mejores decisiones.
          </p>

          <div className="mt-8 grid max-w-lg grid-cols-2 gap-4">
            <div className="rounded-xl border border-white/70 bg-white/70 p-4 shadow-[0_14px_35px_rgba(37,99,235,0.12)] backdrop-blur">
              <HiKontaIcon className="mb-3 size-10 rounded-lg" />
              <div className="text-3xl font-bold text-slate-900">30 días</div>
              <div className="mt-1 text-sm text-slate-600">de prueba Premium</div>
            </div>
            <div className="rounded-xl border border-white/70 bg-white/70 p-4 shadow-[0_14px_35px_rgba(37,99,235,0.12)] backdrop-blur">
              <div className="mb-3 flex size-10 items-center justify-center rounded-lg bg-[#0068ff] text-white">
                <WalletCards className="size-5" />
              </div>
              <div className="text-3xl font-bold text-slate-900">$12.99</div>
              <div className="mt-1 text-sm text-slate-600">USD/mes plan Pro</div>
            </div>
          </div>

          <div className="mt-8 flex items-center gap-2 text-sm text-slate-600">
            <CheckCircle2 className="size-5 text-[#0068ff]" />
            Sin tarjeta de crédito para comenzar. Cancela cuando quieras.
          </div>
        </div>

        <div className="absolute bottom-[-6%] right-[-12%] h-[55%] w-[78%]">
          <Image
            src="/landing/hero%20hikonta.png"
            alt="Dashboard de HiKonta"
            fill
            sizes="55vw"
            className="object-contain object-right-bottom opacity-95 drop-shadow-2xl"
          />
        </div>
      </div>
    </section>
  );
}
