/**
 * Cloud login + sync config. Empty url or anonKey = feature OFF, the app works offline exactly as before.
 * The anon key is public by design; row level security on `mp_progress` guards the data.
 * NEVER put the service-role key here.
 */
export interface CloudConfig { url: string; anonKey: string }

export const CLOUD: CloudConfig = {
  url: 'https://bjdejahnhjavsmqcteyk.supabase.co',
  anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJqZGVqYWhuaGphdnNtcWN0ZXlrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzOTE4MDYsImV4cCI6MjExMTk2NzgwNn0.CrRQLCBZ6ksLm6fzWXCcTi0RPOVU0ejIdmDTvRMkSx8',
};
