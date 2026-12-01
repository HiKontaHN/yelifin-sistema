// components/auth/register-form.tsx
"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { GoogleAuthProvider, signInWithEmailAndPassword, signInWithPopup, signOut, type User } from "firebase/auth";
import { auth, authReady } from "@/lib/firebase";
import { useSWRConfig } from "swr";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Controller, useForm } from "react-hook-form";
import { SearchableSelect } from "@/components/shared/SearchableSelect";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Loader2, Eye, EyeOff } from "lucide-react";
import { toast } from "sonner";
import { ageOnCalendarDate, isCalendarDate, todayInTimeZone } from "@/lib/date-utils";
import { GoogleIcon } from "@/components/auth/google-icon";
import { PasswordRequirements } from "@/components/auth/password-requirements";
import { meetsPasswordPolicy } from "@/lib/password-policy";

const BIRTH_MONTHS = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
].map((label, index) => ({ value: String(index + 1), label }));
const BIRTH_DAYS = Array.from({ length: 31 }, (_, index) => ({
  value: String(index + 1),
  label: String(index + 1),
}));
// Incluye un año adicional para cubrir el cambio de año en UTC; la
// validación exacta por día sigue rechazando a cualquier menor de edad.
const MAX_BIRTH_YEAR = new Date().getUTCFullYear() - 17;
const BIRTH_YEARS = Array.from({ length: 100 }, (_, index) => {
  const year = String(MAX_BIRTH_YEAR - index);
  return { value: year, label: year };
});

function dateOfBirthFromParts(month: string, day: string, year: string) {
  if (!/^\d{1,2}$/.test(month) || !/^\d{1,2}$/.test(day) || !/^\d{4}$/.test(year)) {
    return null;
  }

  const normalizedMonth = month.padStart(2, "0");
  const normalizedDay = day.padStart(2, "0");
  const dateOfBirth = `${year}-${normalizedMonth}-${normalizedDay}`;
  return isCalendarDate(dateOfBirth) ? dateOfBirth : null;
}

function browserTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

const registerSchema = (withGoogle: boolean) => z
  .object({
    name: z.string().min(2, "El nombre debe tener al menos 2 caracteres"),
    email: z.string().email("Email inválido"),
    business_name: z
      .string()
      .min(2, "El nombre del negocio debe tener al menos 2 caracteres"),
    birth_month: z.string().regex(/^(0?[1-9]|1[0-2])$/, "Mes inválido"),
    birth_day: z.string().regex(/^(0?[1-9]|[12]\d|3[01])$/, "Día inválido"),
    birth_year: z.string().regex(/^\d{4}$/, "Año inválido"),
    password: z.string().optional(),
    confirmPassword: z.string().optional(),
  })
  .refine((data) => withGoogle || meetsPasswordPolicy(data.password ?? ""), {
    message: "La contraseña no cumple los requisitos",
    path: ["password"],
  })
  .refine((data) => withGoogle || data.password === data.confirmPassword, {
    message: "Las contraseñas no coinciden",
    path: ["confirmPassword"],
  })
  .refine(
    (data) => dateOfBirthFromParts(data.birth_month, data.birth_day, data.birth_year) !== null,
    {
      message: "Fecha de nacimiento inválida",
      path: ["birth_day"],
    },
  )
  .refine(
    (data) => {
      const dateOfBirth = dateOfBirthFromParts(data.birth_month, data.birth_day, data.birth_year);
      if (!dateOfBirth) return false;

      return ageOnCalendarDate(dateOfBirth, todayInTimeZone(browserTimeZone())) >= 18;
    },
    {
      message: "Debes tener al menos 18 años para crear una cuenta",
      path: ["birth_year"],
    },
  );

type RegisterFormData = z.infer<ReturnType<typeof registerSchema>>;

export function RegisterForm({ partnerCode, googleRegistration }: {
  partnerCode?: string;
  googleRegistration?: boolean;
} = {}) {
  const { push } = useRouter();
  const { mutate } = useSWRConfig();
  const [isLoading, setIsLoading] = useState(false);
  const [selectingGoogle, setSelectingGoogle] = useState(Boolean(googleRegistration));
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [googleConflict, setGoogleConflict] = useState(false);
  const [withGoogle, setWithGoogle] = useState(Boolean(googleRegistration));
  const isBusy = isLoading || selectingGoogle;
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const {
    register,
    control,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
  } = useForm<RegisterFormData>({
    resolver: zodResolver(registerSchema(withGoogle)),
    defaultValues: { name: "", email: "" },
  });

  const checkGoogleAccount = useCallback(async (user: User, signal?: AbortSignal) => {
    if (!user.email || !user.emailVerified) {
      throw new Error("Selecciona una cuenta de Google con correo verificado.");
    }
    const response = await fetch("/api/auth/register?check=google", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ google_id_token: await user.getIdToken() }),
      signal,
    });
    if (signal?.aborted) return;
    if (response.status === 409) {
      setGoogleUser(null);
      setGoogleConflict(true);
      await signOut(auth).catch(() => undefined);
      return;
    }
    if (response.status !== 204) {
      const result = await response.json().catch(() => null);
      throw new Error(result?.error || "No se pudo verificar tu cuenta de Google.");
    }
    setGoogleConflict(false);
    setGoogleUser(user);
    setWithGoogle(true);
    setValue("email", user.email, { shouldValidate: true });
    if (user.displayName) setValue("name", user.displayName);
  }, [setValue]);

  useEffect(() => {
    if (!googleRegistration) return;
    const controller = new AbortController();
    void (async () => {
      try {
        await authReady;
        if (!controller.signal.aborted && auth.currentUser) {
          await checkGoogleAccount(auth.currentUser, controller.signal);
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          toast.error(error instanceof Error ? error.message : "No se pudo verificar tu cuenta de Google.");
        }
      } finally {
        if (!controller.signal.aborted) setSelectingGoogle(false);
      }
    })();
    return () => controller.abort();
  }, [checkGoogleAccount, googleRegistration]);

  const selectGoogle = async () => {
    setSelectingGoogle(true);
    try {
      await authReady;
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      const { user } = await signInWithPopup(auth, provider);
      setGoogleUser(null);
      setWithGoogle(true);
      await checkGoogleAccount(user);
    } catch (error) {
      const code = typeof error === "object" && error && "code" in error ? error.code : null;
      if (code !== "auth/popup-closed-by-user" && code !== "auth/cancelled-popup-request") {
        if (code === "auth/account-exists-with-different-credential") {
          setGoogleUser(null);
          setGoogleConflict(true);
          await signOut(auth).catch(() => undefined);
        } else {
          toast.error(!code && error instanceof Error ? error.message : "No se pudo conectar con Google. Intenta de nuevo.");
        }
      }
    } finally {
      setSelectingGoogle(false);
    }
  };

  const onSubmit = async (data: RegisterFormData) => {
    if (isBusy || googleConflict) return;
    if (withGoogle && (!googleUser || auth.currentUser?.uid !== googleUser.uid)) {
      toast.error("Selecciona tu cuenta de Google para continuar.");
      return;
    }
    setIsLoading(true);

    try {
      const dateOfBirth = dateOfBirthFromParts(data.birth_month, data.birth_day, data.birth_year);
      if (!dateOfBirth) throw new Error("Fecha de nacimiento inválida");

      const response = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(withGoogle && googleUser
            ? { google_id_token: await googleUser.getIdToken() }
            : { email: data.email, password: data.password }),
          display_name: data.name,
          business_name: data.business_name,
          date_of_birth: dateOfBirth,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          locale: navigator.language,
          ...(partnerCode && { partner_code: partnerCode }),
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        if (withGoogle && response.status === 409 && result.code === "google_account_exists") {
          setGoogleConflict(true);
          setGoogleUser(null);
          await signOut(auth).catch(() => undefined);
          return;
        }
        throw new Error(result.error || "Error al crear la cuenta");
      }

      await authReady;
      if (!withGoogle) await signInWithEmailAndPassword(auth, data.email, data.password ?? "");
      const currentUser = auth.currentUser;
      if (!currentUser) throw new Error("No se pudo iniciar la sesión");

      const idToken = await currentUser.getIdToken();
      const sessionResponse = await fetch("/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
      });
      if (!sessionResponse.ok) throw new Error("No se pudo iniciar la sesión");
      await signOut(auth);
      await mutate("/api/auth/me");

      if (withGoogle) {
        toast.success("¡Bienvenido a HiKonta!");
        push("/onboarding");
        return;
      }

      // El servidor usa la cookie de sesión; el SDK ya no conserva al usuario.
      try {
        await fetch("/api/auth/send-verification-email", { method: "POST" });
      } catch (mailError) {
        console.error("No se pudo enviar el correo de verificación:", mailError);
      }

      toast.success(
        "¡Bienvenido a HiKonta! Revisa tu correo para verificar tu cuenta.",
        { duration: 5000 }
      );

      push("/verify-email");
    } catch (error: any) {
      if (!withGoogle) await signOut(auth).catch(() => undefined);

      let errorMessage = "Error al crear la cuenta";

      if (error.message === "Este correo ya está registrado") {
        errorMessage = "Este email ya está registrado";
      } else if (error.message === "Error de configuración del sistema") {
        errorMessage = "Error del sistema. Por favor contacta a soporte.";
      } else if (error.code === "auth/invalid-credential") {
        errorMessage = "Error al autenticar. Intenta iniciar sesión.";
      } else if (error.code === "auth/too-many-requests") {
        errorMessage = "Demasiados intentos. Intenta más tarde.";
      } else if (error.message) {
        errorMessage = error.message;
      }

      toast.error(errorMessage);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-3">
      <Button type="button" variant="outline" className="h-11 w-full rounded-xl" disabled={isBusy} onClick={() => void selectGoogle()}>
        {selectingGoogle ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <GoogleIcon />}
        {googleUser ? "Cambiar cuenta de Google" : "Continuar con Google"}
      </Button>
      {googleConflict && (
        <div role="alert" className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm">
          <p>Este correo ya está registrado. <Link href="/login" className="font-semibold underline">Inicia sesión</Link> con tu cuenta de HiKonta.</p>
          <button
            type="button"
            className="mt-2 font-medium underline"
            onClick={() => {
              setGoogleConflict(false);
              setGoogleUser(null);
              setWithGoogle(false);
              setValue("email", "");
            }}
          >
            Registrarme con otro correo
          </button>
        </div>
      )}
      <div className="grid grid-cols-1 gap-x-3 gap-y-2 min-[480px]:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="name">Nombre completo</Label>
          <Input
            id="name"
            placeholder="Juan Pérez"
            autoComplete="name"
            {...register("name")}
            disabled={isLoading}
            className="h-11 rounded-xl border-slate-200 bg-white text-base"
          />
          {errors.name && (
            <p className="text-sm text-destructive">{errors.name.message}</p>
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="business_name">Nombre de tu negocio</Label>
          <Input
            id="business_name"
            placeholder="Mi Emprendimiento"
            autoComplete="organization"
            {...register("business_name")}
            disabled={isLoading}
            className="h-11 rounded-xl border-slate-200 bg-white text-base"
          />
          {errors.business_name && (
            <p className="text-sm text-destructive">
              {errors.business_name.message}
            </p>
          )}
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          type="email"
          placeholder="tu@email.com"
          autoComplete="email"
          {...register("email")}
          readOnly={withGoogle}
          disabled={isBusy}
          className="h-11 rounded-xl border-slate-200 bg-white text-base"
        />
        {errors.email && (
          <p className="text-sm text-destructive">{errors.email.message}</p>
        )}
      </div>

      <fieldset className="space-y-1.5">
        <legend className="text-sm font-medium leading-none">Fecha de nacimiento</legend>
        <div className="grid grid-cols-[1fr_1fr_1.35fr] gap-2">
          <div className="space-y-1">
            <Label htmlFor="birth_month" className="text-xs text-muted-foreground">Mes</Label>
            <Controller
              name="birth_month"
              control={control}
              render={({ field }) => (
                <SearchableSelect
                  id="birth_month"
                  value={field.value ?? ""}
                  onValueChange={field.onChange}
                  items={BIRTH_MONTHS}
                  placeholder="Mes"
                  searchPlaceholder="Buscar mes..."
                  disabled={isLoading}
                  className="h-11 w-full border-slate-200 bg-white text-base"
                  contentClassName="min-w-48"
                />
              )}
            />
            {errors.birth_month && (
              <p className="text-xs text-destructive">{errors.birth_month.message}</p>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor="birth_day" className="text-xs text-muted-foreground">Día</Label>
            <Controller
              name="birth_day"
              control={control}
              render={({ field }) => (
                <SearchableSelect
                  id="birth_day"
                  value={field.value ?? ""}
                  onValueChange={field.onChange}
                  items={BIRTH_DAYS}
                  placeholder="Día"
                  searchPlaceholder="Buscar día..."
                  disabled={isLoading}
                  className="h-11 w-full border-slate-200 bg-white text-base"
                  contentClassName="min-w-36"
                />
              )}
            />
            {errors.birth_day && (
              <p className="text-xs text-destructive">{errors.birth_day.message}</p>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor="birth_year" className="text-xs text-muted-foreground">Año</Label>
            <Controller
              name="birth_year"
              control={control}
              render={({ field }) => (
                <SearchableSelect
                  id="birth_year"
                  value={field.value ?? ""}
                  onValueChange={field.onChange}
                  items={BIRTH_YEARS}
                  placeholder="Año"
                  searchPlaceholder="Buscar año..."
                  disabled={isLoading}
                  className="h-11 w-full border-slate-200 bg-white text-base"
                  contentClassName="min-w-40"
                  align="end"
                />
              )}
            />
            {errors.birth_year && (
              <p className="text-xs text-destructive">{errors.birth_year.message}</p>
            )}
          </div>
        </div>
      </fieldset>

      {!withGoogle && <div className="grid grid-cols-1 gap-x-3 gap-y-2 min-[480px]:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="password">Contraseña</Label>
          <div className="relative">
            <Input
              id="password"
              type={showPassword ? "text" : "password"}
              placeholder="••••••••"
              autoComplete="new-password"
              {...register("password")}
              aria-describedby="register-password-requirements"
              aria-invalid={Boolean(errors.password)}
              disabled={isLoading}
              className="h-11 rounded-xl border-slate-200 bg-white pr-10 text-base"
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-900"
              tabIndex={-1}
            >
              {showPassword ? (
                <EyeOff className="size-4" />
              ) : (
                <Eye className="size-4" />
              )}
            </button>
          </div>
          {errors.password && (
            <p className="text-sm text-destructive">{errors.password.message}</p>
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="confirmPassword">Confirmar contraseña</Label>
          <div className="relative">
            <Input
              id="confirmPassword"
              type={showConfirmPassword ? "text" : "password"}
              placeholder="••••••••"
              autoComplete="new-password"
              {...register("confirmPassword")}
              disabled={isLoading}
              className="h-11 rounded-xl border-slate-200 bg-white pr-10 text-base"
            />
            <button
              type="button"
              onClick={() =>
                setShowConfirmPassword(!showConfirmPassword)
              }
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-900"
              tabIndex={-1}
            >
              {showConfirmPassword ? (
                <EyeOff className="size-4" />
              ) : (
                <Eye className="size-4" />
              )}
            </button>
          </div>
          {errors.confirmPassword && (
            <p className="text-sm text-destructive">
              {errors.confirmPassword.message}
            </p>
          )}
        </div>
        <div id="register-password-requirements" className="min-[480px]:col-span-2">
          <PasswordRequirements password={watch("password") ?? ""} className="gap-y-1 min-[480px]:grid-cols-3" />
        </div>
      </div>}

      <Button type="submit" className="h-11 w-full rounded-xl bg-[#8cff00] text-base font-bold text-black hover:bg-[#7ce600]" disabled={isBusy || googleConflict || (withGoogle && !googleUser)}>
        {isLoading ? (
          <>
            <Loader2 className="mr-2 size-4 animate-spin" />
            Creando cuenta…
          </>
        ) : (
          "Comenzar prueba de 30 días"
        )}
      </Button>

      <div className="text-center space-y-1">
        <p className="text-xs text-muted-foreground">
          La prueba no requiere tarjeta y termina sin cobro. Solo pagas si eliges un plan, agregas un método de pago y confirmas la suscripción mensual.
        </p>
        <p className="text-xs text-muted-foreground">
          Al crear una cuenta, aceptas nuestros{" "}
          <a href="/terms" className="underline hover:text-primary">
            términos de servicio
          </a>{" "}
          y{" "}
          <a href="/privacy" className="underline hover:text-primary">
            política de privacidad
          </a>.
        </p>
      </div>
    </form>
  );
}
