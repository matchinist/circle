import postgres from "postgres";

export const connect = (url: string) => postgres(url, { onnotice: () => {} });
export type Sql = ReturnType<typeof connect>;
