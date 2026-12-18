/**
 * Database types for the tables in supabase/migrations.
 * Hand-written for the foundation migration; once a Supabase project exists, regenerate with:
 *   supabase gen types typescript --project-id <id> > apps/web/lib/database.types.ts
 */
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type Intent = "answer" | "understand" | "master";

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: {
          user_id: string;
          display_name: string | null;
          companion_name: string | null;
          timezone: string;
          daily_minutes: number | null;
          default_intent: Intent;
          memory_enabled: boolean;
          age_attested_at: string | null;
          onboarded_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: {
          display_name?: string | null;
          companion_name?: string | null;
          timezone?: string;
          daily_minutes?: number | null;
          default_intent?: Intent;
          memory_enabled?: boolean;
          age_attested_at?: string | null;
          onboarded_at?: string | null;
        };
        Relationships: [];
      };
      spaces: {
        Row: {
          id: string;
          user_id: string;
          title: string;
          goal: string | null;
          deadline: string | null;
          default_intent: Intent | null;
          memory_enabled: boolean;
          is_general: boolean;
          archived_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          title: string;
          goal?: string | null;
          deadline?: string | null;
          default_intent?: Intent | null;
          memory_enabled?: boolean;
          is_general?: boolean;
          archived_at?: string | null;
        };
        Update: {
          title?: string;
          goal?: string | null;
          deadline?: string | null;
          default_intent?: Intent | null;
          memory_enabled?: boolean;
          archived_at?: string | null;
        };
        Relationships: [];
      };
      learner_assertions: {
        Row: {
          id: string;
          user_id: string;
          layer: "knowledge" | "behaviour" | "thinking" | "goals";
          key: string;
          statement: string;
          confidence: number;
          scope: string;
          source: "observed" | "stated_by_learner" | "onboarding";
          evidence_ids: string[];
          user_visible: boolean;
          disabled_by_user: boolean;
          last_confirmed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          layer: "knowledge" | "behaviour" | "thinking" | "goals";
          key: string;
          statement: string;
          confidence: number;
          scope?: string;
          source: "observed" | "stated_by_learner" | "onboarding";
          evidence_ids?: string[];
          user_visible?: boolean;
          disabled_by_user?: boolean;
          last_confirmed_at?: string | null;
        };
        Update: {
          statement?: string;
          confidence?: number;
          user_visible?: boolean;
          disabled_by_user?: boolean;
          last_confirmed_at?: string | null;
        };
        Relationships: [];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      complete_onboarding: {
        Args: {
          p_timezone: string;
          p_companion_name?: string | null;
          p_goal?: string | null;
          p_space_title?: string | null;
          p_deadline?: string | null;
          p_assertions?: Json;
        };
        Returns: string | null;
      };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};
