import { createElement } from "react";
import type { MouseEvent, PointerEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useSheetDrag } from "../use-sheet-drag";

class Header {
  setPointerCapture = jest.fn();
  releasePointerCapture = jest.fn();
  contains = (target: unknown) => target === this;
  closest = () => this;
}

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const originalElement = Object.getOwnPropertyDescriptor(globalThis, "Element");

beforeEach(() => {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { innerHeight: 800, matchMedia: () => ({ matches: true }) },
  });
  Object.defineProperty(globalThis, "Element", { configurable: true, value: Header });
});

afterEach(() => {
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else Reflect.deleteProperty(globalThis, "window");
  if (originalElement) Object.defineProperty(globalThis, "Element", originalElement);
  else Reflect.deleteProperty(globalThis, "Element");
});

function setup(open = true) {
  const onOpenChange = jest.fn();
  const header = new Header();
  let handlers!: ReturnType<typeof useSheetDrag>["dragRegionProps"];

  function Harness() {
    const { sheetRef, dragRegionProps } = useSheetDrag({ open, onOpenChange, mediaQuery: "(width < 64rem)" });
    sheetRef.current = { offsetHeight: 600 } as HTMLDivElement;
    handlers = dragRegionProps;
    return null;
  }

  renderToStaticMarkup(createElement(Harness));

  const pointer = (type: string, clientY: number, timeStamp: number) => ({
    type, clientX: 20, clientY, timeStamp, isPrimary: true, pointerId: 1, button: 0,
    target: header, currentTarget: header,
  }) as unknown as PointerEvent<HTMLElement>;

  return { handlers, pointer, onOpenChange, header };
}

it("closes on a downward drag from the cart button and suppresses the trailing click", () => {
  const { handlers, pointer, onOpenChange, header } = setup();

  handlers.onPointerDown(pointer("pointerdown", 100, 0));
  handlers.onPointerMove(pointer("pointermove", 340, 400));
  handlers.onPointerUp(pointer("pointerup", 340, 500));
  const click = { detail: 1, preventDefault: jest.fn(), stopPropagation: jest.fn() };
  handlers.onClickCapture(click as unknown as MouseEvent<HTMLElement>);

  expect(header.setPointerCapture).toHaveBeenCalledWith(1);
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(click.preventDefault).toHaveBeenCalledTimes(1);
  expect(click.stopPropagation).toHaveBeenCalledTimes(1);
});

it("keeps a normal tap on the collapsed cart available to its button", () => {
  const { handlers, pointer, onOpenChange, header } = setup(false);

  handlers.onPointerDown(pointer("pointerdown", 100, 0));
  handlers.onPointerUp(pointer("pointerup", 100, 60));
  const click = { detail: 1, preventDefault: jest.fn(), stopPropagation: jest.fn() };
  handlers.onClickCapture(click as unknown as MouseEvent<HTMLElement>);

  expect(header.setPointerCapture).not.toHaveBeenCalled();
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(click.preventDefault).not.toHaveBeenCalled();
});
