import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

type LoginFields = { email: string; password: string };

const mockGetIdToken = jest.fn();
const mockHandleSubmit = jest.fn((submit: (fields: LoginFields) => Promise<void>) => submit);
const mockGoogleButton = jest.fn<void, [() => void]>();
const mockUser = { email: "user@example.com", getIdToken: mockGetIdToken };

jest.mock("firebase/auth", () => ({
  GoogleAuthProvider: class {
    setCustomParameters() {}
  },
  signInWithEmailAndPassword: async () => ({ user: mockUser }),
  signInWithPopup: async () => ({ user: mockUser }),
  signOut: async () => undefined,
}));
jest.mock("@/lib/firebase", () => ({ auth: {}, authReady: Promise.resolve() }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock("swr", () => ({ useSWRConfig: () => ({ mutate: jest.fn() }) }));
jest.mock("react-hook-form", () => ({
  useForm: () => ({
    register: () => ({}),
    handleSubmit: mockHandleSubmit,
    formState: { errors: {} },
  }),
}));
jest.mock("@/components/ui/button", () => ({
  Button: ({ onClick }: { onClick?: () => void }) => {
    if (onClick) mockGoogleButton(onClick);
    return null;
  },
}));

import { LoginForm } from "@/components/auth/login-form";

beforeEach(() => {
  jest.clearAllMocks();
  mockGetIdToken.mockResolvedValue("firebase-token");
  jest.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({}));
  renderToStaticMarkup(createElement(LoginForm));
});

afterEach(() => jest.restoreAllMocks());

test("el login con contraseña reutiliza el token recién emitido por Firebase", async () => {
  const [submit] = mockHandleSubmit.mock.calls[0];
  await submit({ email: "user@example.com", password: "test-password" });

  expect(mockGetIdToken).toHaveBeenCalledWith(false);
  expect(fetch).toHaveBeenCalledWith("/api/auth/login", expect.objectContaining({
    body: JSON.stringify({ idToken: "firebase-token" }),
  }));
});

test("el login con Google sigue pidiendo un token actualizado antes de crear la sesión", async () => {
  const [click] = mockGoogleButton.mock.calls[0];
  click();
  await new Promise<void>((resolve) => setImmediate(resolve));

  expect(mockGetIdToken).toHaveBeenCalledWith(true);
  expect(fetch).toHaveBeenCalledWith("/api/auth/login", expect.objectContaining({
    body: JSON.stringify({ idToken: "firebase-token" }),
  }));
});
