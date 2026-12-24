const METHOD_KEY = "fieldio.login.method";
export type LoginMethod = "email" | "phone";

/** The sign-in form this device showed last, so signing out returns to the same one. */
export const rememberedLoginMethod = (): LoginMethod => (window.localStorage.getItem(METHOD_KEY) === "phone" ? "phone" : "email");
export const rememberLoginMethod = (method: LoginMethod) => window.localStorage.setItem(METHOD_KEY, method);
