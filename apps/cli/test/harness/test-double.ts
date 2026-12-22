/** `T` with every field optional at every depth, including what its functions return. */
export type DoubleOf<T> =
  | T
  | (T extends (...args: infer Args) => infer Result
      ? (...args: Args) => DoubleOf<Result>
      : T extends Promise<infer Value>
        ? Promise<DoubleOf<Value>>
        : T extends readonly (infer Item)[]
          ? readonly DoubleOf<Item>[]
          : { readonly [Key in keyof T]?: DoubleOf<T[Key]> });

/**
 * Stand in for a wide dependency with only the fields a test reaches. Unlike
 * `{…} as unknown as T`, a misspelled or wrongly typed field is a type error.
 */
export function testDouble<T>(fields: DoubleOf<T>): T {
  // SAFETY: a test that reaches a field it left out fails on that read, which is the point.
  return fields as T;
}
