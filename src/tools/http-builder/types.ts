export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";

export type OutputFormat = "curl" | "powershell" | "fetch";

export type AuthType = "none" | "bearer" | "basic" | "apikey";

export type BodyType = "none" | "json" | "form-urlencoded" | "multipart" | "raw";

export interface KeyValueItem {
  id: string;
  enabled: boolean;
  key: string;
  value: string;
  /** Used for multipart/form-data fields */
  fieldType?: "text" | "file";
}

export interface AuthConfig {
  type: AuthType;
  bearerToken: string;
  basicUsername: string;
  basicPassword: string;
  apiKeyName: string;
  apiKeyValue: string;
  apiKeyIn: "header" | "query";
}

export interface RequestOptions {
  followRedirects: boolean;
  insecure: boolean;
  compressed: boolean;
  timeout: number;
}

export interface HttpRequestSpec {
  method: HttpMethod;
  url: string;
  queryParams: KeyValueItem[];
  headers: KeyValueItem[];
  cookies: KeyValueItem[];
  auth: AuthConfig;
  bodyType: BodyType;
  jsonBody: string;
  rawBody: string;
  rawContentType: string;
  formParams: KeyValueItem[];
  multipartParams: KeyValueItem[];
  options: RequestOptions;
}

export function createEmptyItem(fieldType?: "text" | "file"): KeyValueItem {
  return {
    id: Math.random().toString(36).slice(2, 10),
    enabled: true,
    key: "",
    value: "",
    ...(fieldType ? { fieldType } : {}),
  };
}

export function createDefaultSpec(): HttpRequestSpec {
  return {
    method: "GET",
    url: "https://api.example.com/v1/users",
    queryParams: [
      { id: "q1", enabled: true, key: "page", value: "1" },
      { id: "q2", enabled: true, key: "limit", value: "20" },
    ],
    headers: [{ id: "h1", enabled: true, key: "Accept", value: "application/json" }],
    cookies: [],
    auth: {
      type: "none",
      bearerToken: "",
      basicUsername: "",
      basicPassword: "",
      apiKeyName: "X-API-Key",
      apiKeyValue: "",
      apiKeyIn: "header",
    },
    bodyType: "none",
    jsonBody: '{\n  "name": "Alice",\n  "role": "admin"\n}',
    rawBody: "",
    rawContentType: "text/plain",
    formParams: [{ id: "f1", enabled: true, key: "", value: "" }],
    multipartParams: [{ id: "m1", enabled: true, key: "", value: "", fieldType: "text" }],
    options: {
      followRedirects: true,
      insecure: false,
      compressed: false,
      timeout: 0,
    },
  };
}
