import { app } from "./app";
import { env } from "./lib/env";

app.listen(env.port);

console.log(`AI API North Bot running at http://localhost:${env.port}`);
console.log(`Swagger UI: http://localhost:${env.port}/swagger`);
