function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing env var: ${name}`);
  return value;
}

export const env = {
  googleApiKey: required("GOOGLE_API_KEY"),
  botnoiApiKey: required("BOTNOI_API_KEY"),
  botnoiVoiceId: process.env.BOTNOI_VOICE_ID ?? "87",
  jwtSecret: required("JWT_SECRET"),
  port: Number(process.env.PORT ?? 3000),
};
