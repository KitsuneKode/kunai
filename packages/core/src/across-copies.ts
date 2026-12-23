/**
 * A source pack (`@kunai/providers/pack`) is a separate bundle with its own copy
 * of this package. Module variables and `instanceof` stop at a copy's edge, so
 * the few things both sides must agree on go through `Symbol.for`, which is
 * shared by the whole process.
 *
 * Installed apps keep running packs built years later. Never change what an
 * existing key holds; add a new key instead.
 */

/** One mutable object per `key`, whichever copy asks for it first. */
export function sharedAcrossCopies<T extends object>(key: string, create: () => T): T {
  const symbol = Symbol.for(`kunai.shared.${key}`);
  // Only this function writes the symbol, always with the T its key stands for.
  const existing: T | undefined = Object.getOwnPropertyDescriptor(globalThis, symbol)?.value;
  if (existing) return existing;
  const created = create();
  Object.defineProperty(globalThis, symbol, { value: created });
  return created;
}

const ERROR_KIND = Symbol.for("kunai.error-kind");

/** Make `value instanceof errorClass` true for the same class in another copy. */
export function recognizeAcrossCopies(
  errorClass: { readonly prototype: Error } & Function,
  kind: string,
): void {
  Object.defineProperty(errorClass.prototype, ERROR_KIND, { value: kind });
  Object.defineProperty(errorClass, Symbol.hasInstance, {
    value(this: Function, value: Error | null | undefined): boolean {
      // A subclass inherits this method but did not register a kind of its own.
      if (this !== errorClass) return Function.prototype[Symbol.hasInstance].call(this, value);
      if (!(value instanceof Error)) return false;
      for (let proto = Object.getPrototypeOf(value); proto; proto = Object.getPrototypeOf(proto)) {
        if (Object.hasOwn(proto, ERROR_KIND) && proto[ERROR_KIND] === kind) return true;
      }
      return false;
    },
  });
}
