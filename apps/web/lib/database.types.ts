export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      graphql: { Args: { extensions?: Json; operationName?: string; query?: string; variables?: Json }; Returns: Json };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      ai_usage: {
        Row: {
          cached_input_tokens: number | null;
          cost_usd: number | null;
          created_at: string;
          id: number;
          input_tokens: number | null;
          latency_ms: number | null;
          model: string;
          output_tokens: number | null;
          prompt_version: string | null;
          status: string | null;
          task: string;
          tier: string;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          cached_input_tokens?: number | null;
          cost_usd?: number | null;
          created_at?: string;
          id?: number;
          input_tokens?: number | null;
          latency_ms?: number | null;
          model: string;
          output_tokens?: number | null;
          prompt_version?: string | null;
          status?: string | null;
          task: string;
          tier: string;
          user_id?: string | null;
        };
        Update: {
          cached_input_tokens?: number | null;
          cost_usd?: number | null;
          created_at?: string;
          id?: number;
          input_tokens?: number | null;
          latency_ms?: number | null;
          model?: string;
          output_tokens?: number | null;
          prompt_version?: string | null;
          status?: string | null;
          task?: string;
          tier?: string;
          user_id?: string | null;
        };
        Relationships: [];
      };
      artifacts: {
        Row: {
          content: NonNullable<Json>;
          created_at: string;
          created_from_message_id: string | null;
          id: string;
          kind: string;
          space_id: string;
          title: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          content: NonNullable<Json>;
          created_at?: string;
          created_from_message_id?: string | null;
          id?: string;
          kind: string;
          space_id: string;
          title: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          content?: NonNullable<Json>;
          created_at?: string;
          created_from_message_id?: string | null;
          id?: string;
          kind?: string;
          space_id?: string;
          title?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "artifacts_created_from_message_id_fkey";
            columns: ["created_from_message_id"];
            isOneToOne: false;
            referencedRelation: "messages";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "artifacts_space_id_fkey";
            columns: ["space_id"];
            isOneToOne: false;
            referencedRelation: "spaces";
            referencedColumns: ["id"];
          },
        ];
      };
      concept_edges: {
        Row: {
          from_concept: string;
          to_concept: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          from_concept: string;
          to_concept: string;
          user_id: string;
        };
        Update: {
          from_concept?: string;
          to_concept?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "concept_edges_from_concept_fkey";
            columns: ["from_concept"];
            isOneToOne: false;
            referencedRelation: "concepts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "concept_edges_to_concept_fkey";
            columns: ["to_concept"];
            isOneToOne: false;
            referencedRelation: "concepts";
            referencedColumns: ["id"];
          },
        ];
      };
      concepts: {
        Row: {
          citation_quote: string | null;
          created_at: string;
          definition: string | null;
          definition_chunk_id: string | null;
          exam_critical: boolean;
          id: string;
          importance: number;
          merged_into: string | null;
          name: string;
          source_id: string | null;
          space_id: string;
          status: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          citation_quote?: string | null;
          created_at?: string;
          definition?: string | null;
          definition_chunk_id?: string | null;
          exam_critical?: boolean;
          id?: string;
          importance?: number;
          merged_into?: string | null;
          name: string;
          source_id?: string | null;
          space_id: string;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          citation_quote?: string | null;
          created_at?: string;
          definition?: string | null;
          definition_chunk_id?: string | null;
          exam_critical?: boolean;
          id?: string;
          importance?: number;
          merged_into?: string | null;
          name?: string;
          source_id?: string | null;
          space_id?: string;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "concepts_definition_chunk_id_fkey";
            columns: ["definition_chunk_id"];
            isOneToOne: false;
            referencedRelation: "source_chunks";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "concepts_merged_into_fkey";
            columns: ["merged_into"];
            isOneToOne: false;
            referencedRelation: "concepts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "concepts_source_id_fkey";
            columns: ["source_id"];
            isOneToOne: false;
            referencedRelation: "sources";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "concepts_space_id_fkey";
            columns: ["space_id"];
            isOneToOne: false;
            referencedRelation: "spaces";
            referencedColumns: ["id"];
          },
        ];
      };
      evidence_events: {
        Row: {
          assistance: string;
          concept_id: string;
          confidence_before: number | null;
          context: string | null;
          created_at: string;
          grader: string | null;
          grader_version: string | null;
          id: string;
          latency_ms: number | null;
          message_id: string | null;
          outcome: string;
          practice_item_id: string | null;
          rationale: string | null;
          score: number | null;
          type: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          assistance?: string;
          concept_id: string;
          confidence_before?: number | null;
          context?: string | null;
          created_at?: string;
          grader?: string | null;
          grader_version?: string | null;
          id?: string;
          latency_ms?: number | null;
          message_id?: string | null;
          outcome: string;
          practice_item_id?: string | null;
          rationale?: string | null;
          score?: number | null;
          type: string;
          user_id: string;
        };
        Update: {
          assistance?: string;
          concept_id?: string;
          confidence_before?: number | null;
          context?: string | null;
          created_at?: string;
          grader?: string | null;
          grader_version?: string | null;
          id?: string;
          latency_ms?: number | null;
          message_id?: string | null;
          outcome?: string;
          practice_item_id?: string | null;
          rationale?: string | null;
          score?: number | null;
          type?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "evidence_events_concept_id_fkey";
            columns: ["concept_id"];
            isOneToOne: false;
            referencedRelation: "concepts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "evidence_events_message_id_fkey";
            columns: ["message_id"];
            isOneToOne: false;
            referencedRelation: "messages";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "evidence_events_practice_item_id_fkey";
            columns: ["practice_item_id"];
            isOneToOne: false;
            referencedRelation: "practice_items";
            referencedColumns: ["id"];
          },
        ];
      };
      feedback: {
        Row: {
          created_at: string;
          evidence_event_id: string | null;
          id: string;
          kind: string;
          message_id: string | null;
          note: string | null;
          reason: string | null;
          resolution: string | null;
          status: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          evidence_event_id?: string | null;
          id?: string;
          kind: string;
          message_id?: string | null;
          note?: string | null;
          reason?: string | null;
          resolution?: string | null;
          status?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          evidence_event_id?: string | null;
          id?: string;
          kind?: string;
          message_id?: string | null;
          note?: string | null;
          reason?: string | null;
          resolution?: string | null;
          status?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "feedback_evidence_event_id_fkey";
            columns: ["evidence_event_id"];
            isOneToOne: false;
            referencedRelation: "evidence_events";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "feedback_message_id_fkey";
            columns: ["message_id"];
            isOneToOne: false;
            referencedRelation: "messages";
            referencedColumns: ["id"];
          },
        ];
      };
      learner_assertions: {
        Row: {
          confidence: number;
          created_at: string;
          disabled_by_user: boolean;
          evidence_ids: string[];
          id: string;
          key: string;
          last_confirmed_at: string | null;
          layer: string;
          scope: string;
          source: string;
          statement: string;
          updated_at: string;
          user_id: string;
          user_visible: boolean;
        };
        ComputedFields: never;
        Insert: {
          confidence: number;
          created_at?: string;
          disabled_by_user?: boolean;
          evidence_ids?: string[];
          id?: string;
          key: string;
          last_confirmed_at?: string | null;
          layer: string;
          scope?: string;
          source: string;
          statement: string;
          updated_at?: string;
          user_id: string;
          user_visible?: boolean;
        };
        Update: {
          confidence?: number;
          created_at?: string;
          disabled_by_user?: boolean;
          evidence_ids?: string[];
          id?: string;
          key?: string;
          last_confirmed_at?: string | null;
          layer?: string;
          scope?: string;
          source?: string;
          statement?: string;
          updated_at?: string;
          user_id?: string;
          user_visible?: boolean;
        };
        Relationships: [];
      };
      mastery_states: {
        Row: {
          concept_id: string;
          difficulty: number | null;
          last_review_at: string | null;
          level: number;
          level_reached_at: string | null;
          next_review_at: string | null;
          stability: number | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          concept_id: string;
          difficulty?: number | null;
          last_review_at?: string | null;
          level?: number;
          level_reached_at?: string | null;
          next_review_at?: string | null;
          stability?: number | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          concept_id?: string;
          difficulty?: number | null;
          last_review_at?: string | null;
          level?: number;
          level_reached_at?: string | null;
          next_review_at?: string | null;
          stability?: number | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "mastery_states_concept_id_fkey";
            columns: ["concept_id"];
            isOneToOne: true;
            referencedRelation: "concepts";
            referencedColumns: ["id"];
          },
        ];
      };
      memories: {
        Row: {
          content: string;
          created_at: string;
          embedding: string | null;
          id: string;
          kind: string;
          source_message_ids: string[];
          space_id: string | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          content: string;
          created_at?: string;
          embedding?: string | null;
          id?: string;
          kind: string;
          source_message_ids?: string[];
          space_id?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          content?: string;
          created_at?: string;
          embedding?: string | null;
          id?: string;
          kind?: string;
          source_message_ids?: string[];
          space_id?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "memories_space_id_fkey";
            columns: ["space_id"];
            isOneToOne: false;
            referencedRelation: "spaces";
            referencedColumns: ["id"];
          },
        ];
      };
      message_citations: {
        Row: {
          chunk_id: string;
          message_id: string;
          segment_index: number;
          user_id: string;
          verified: string | null;
        };
        ComputedFields: never;
        Insert: {
          chunk_id: string;
          message_id: string;
          segment_index: number;
          user_id: string;
          verified?: string | null;
        };
        Update: {
          chunk_id?: string;
          message_id?: string;
          segment_index?: number;
          user_id?: string;
          verified?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "message_citations_chunk_id_fkey";
            columns: ["chunk_id"];
            isOneToOne: false;
            referencedRelation: "source_chunks";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "message_citations_message_id_fkey";
            columns: ["message_id"];
            isOneToOne: false;
            referencedRelation: "messages";
            referencedColumns: ["id"];
          },
        ];
      };
      messages: {
        Row: {
          content: string;
          created_at: string;
          id: string;
          intent: string | null;
          model: string | null;
          model_tier: string | null;
          prompt_version: string | null;
          retrieval: Json | null;
          role: string;
          segments: Json | null;
          session_id: string;
          stance: string | null;
          status: string;
          strategy: Json | null;
          superseded_at: string | null;
          user_id: string;
          verification: string | null;
        };
        ComputedFields: never;
        Insert: {
          content: string;
          created_at?: string;
          id?: string;
          intent?: string | null;
          model?: string | null;
          model_tier?: string | null;
          prompt_version?: string | null;
          retrieval?: Json | null;
          role: string;
          segments?: Json | null;
          session_id: string;
          stance?: string | null;
          status?: string;
          strategy?: Json | null;
          superseded_at?: string | null;
          user_id: string;
          verification?: string | null;
        };
        Update: {
          content?: string;
          created_at?: string;
          id?: string;
          intent?: string | null;
          model?: string | null;
          model_tier?: string | null;
          prompt_version?: string | null;
          retrieval?: Json | null;
          role?: string;
          segments?: Json | null;
          session_id?: string;
          stance?: string | null;
          status?: string;
          strategy?: Json | null;
          superseded_at?: string | null;
          user_id?: string;
          verification?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "messages_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      misconceptions: {
        Row: {
          cleared_at: string | null;
          clearing_correct_count: number;
          concept_id: string;
          created_at: string;
          first_event_id: string | null;
          id: string;
          statement: string;
          status: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          cleared_at?: string | null;
          clearing_correct_count?: number;
          concept_id: string;
          created_at?: string;
          first_event_id?: string | null;
          id?: string;
          statement: string;
          status?: string;
          user_id: string;
        };
        Update: {
          cleared_at?: string | null;
          clearing_correct_count?: number;
          concept_id?: string;
          created_at?: string;
          first_event_id?: string | null;
          id?: string;
          statement?: string;
          status?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "misconceptions_concept_id_fkey";
            columns: ["concept_id"];
            isOneToOne: false;
            referencedRelation: "concepts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "misconceptions_first_event_id_fkey";
            columns: ["first_event_id"];
            isOneToOne: false;
            referencedRelation: "evidence_events";
            referencedColumns: ["id"];
          },
        ];
      };
      practice_items: {
        Row: {
          answer_key: string | null;
          concept_ids: string[];
          created_at: string;
          difficulty: number | null;
          generator_version: string | null;
          id: string;
          options: Json | null;
          rubric: Json | null;
          source_chunk_ids: string[];
          space_id: string;
          stem: string;
          target_level: number;
          type: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          answer_key?: string | null;
          concept_ids: string[];
          created_at?: string;
          difficulty?: number | null;
          generator_version?: string | null;
          id?: string;
          options?: Json | null;
          rubric?: Json | null;
          source_chunk_ids?: string[];
          space_id: string;
          stem: string;
          target_level: number;
          type: string;
          user_id: string;
        };
        Update: {
          answer_key?: string | null;
          concept_ids?: string[];
          created_at?: string;
          difficulty?: number | null;
          generator_version?: string | null;
          id?: string;
          options?: Json | null;
          rubric?: Json | null;
          source_chunk_ids?: string[];
          space_id?: string;
          stem?: string;
          target_level?: number;
          type?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "practice_items_space_id_fkey";
            columns: ["space_id"];
            isOneToOne: false;
            referencedRelation: "spaces";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          age_attested_at: string | null;
          companion_name: string | null;
          created_at: string;
          daily_minutes: number | null;
          default_intent: string;
          display_name: string | null;
          memory_enabled: boolean;
          onboarded_at: string | null;
          timezone: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          age_attested_at?: string | null;
          companion_name?: string | null;
          created_at?: string;
          daily_minutes?: number | null;
          default_intent?: string;
          display_name?: string | null;
          memory_enabled?: boolean;
          onboarded_at?: string | null;
          timezone?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          age_attested_at?: string | null;
          companion_name?: string | null;
          created_at?: string;
          daily_minutes?: number | null;
          default_intent?: string;
          display_name?: string | null;
          memory_enabled?: boolean;
          onboarded_at?: string | null;
          timezone?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      review_queue: {
        Row: {
          concept_id: string;
          created_at: string;
          due_at: string;
          id: string;
          practice_item_id: string | null;
          status: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          concept_id: string;
          created_at?: string;
          due_at: string;
          id?: string;
          practice_item_id?: string | null;
          status?: string;
          user_id: string;
        };
        Update: {
          concept_id?: string;
          created_at?: string;
          due_at?: string;
          id?: string;
          practice_item_id?: string | null;
          status?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "review_queue_concept_id_fkey";
            columns: ["concept_id"];
            isOneToOne: false;
            referencedRelation: "concepts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "review_queue_practice_item_id_fkey";
            columns: ["practice_item_id"];
            isOneToOne: false;
            referencedRelation: "practice_items";
            referencedColumns: ["id"];
          },
        ];
      };
      sessions: {
        Row: {
          created_at: string;
          ended_at: string | null;
          id: string;
          incognito: boolean;
          intent: string;
          last_message_at: string;
          rolling_summary: string | null;
          space_id: string;
          started_at: string;
          summary: string | null;
          title: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          ended_at?: string | null;
          id?: string;
          incognito?: boolean;
          intent?: string;
          last_message_at?: string;
          rolling_summary?: string | null;
          space_id: string;
          started_at?: string;
          summary?: string | null;
          title?: string | null;
          user_id: string;
        };
        Update: {
          created_at?: string;
          ended_at?: string | null;
          id?: string;
          incognito?: boolean;
          intent?: string;
          last_message_at?: string;
          rolling_summary?: string | null;
          space_id?: string;
          started_at?: string;
          summary?: string | null;
          title?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "sessions_space_id_fkey";
            columns: ["space_id"];
            isOneToOne: false;
            referencedRelation: "spaces";
            referencedColumns: ["id"];
          },
        ];
      };
      source_chunks: {
        Row: {
          content: string;
          context_header: string | null;
          created_at: string;
          embedding: string | null;
          fts: unknown;
          heading_path: string[];
          id: string;
          index_version: number;
          ordinal: number;
          page_end: number | null;
          page_start: number | null;
          source_id: string;
          space_id: string;
          token_count: number | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          content: string;
          context_header?: string | null;
          created_at?: string;
          embedding?: string | null;
          fts?: never;
          heading_path?: string[];
          id?: string;
          index_version?: number;
          ordinal: number;
          page_end?: number | null;
          page_start?: number | null;
          source_id: string;
          space_id: string;
          token_count?: number | null;
          user_id: string;
        };
        Update: {
          content?: string;
          context_header?: string | null;
          created_at?: string;
          embedding?: string | null;
          fts?: never;
          heading_path?: string[];
          id?: string;
          index_version?: number;
          ordinal?: number;
          page_end?: number | null;
          page_start?: number | null;
          source_id?: string;
          space_id?: string;
          token_count?: number | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "source_chunks_source_id_fkey";
            columns: ["source_id"];
            isOneToOne: false;
            referencedRelation: "sources";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "source_chunks_space_id_fkey";
            columns: ["space_id"];
            isOneToOne: false;
            referencedRelation: "spaces";
            referencedColumns: ["id"];
          },
        ];
      };
      sources: {
        Row: {
          chunk_count: number;
          concepts_status: string;
          created_at: string;
          error: string | null;
          id: string;
          index_version: number;
          kind: string;
          mime_type: string | null;
          page_count: number | null;
          processed_at: string | null;
          size_bytes: number;
          space_id: string;
          stage: string | null;
          status: string;
          storage_path: string | null;
          title: string;
          updated_at: string;
          url: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          chunk_count?: number;
          concepts_status?: string;
          created_at?: string;
          error?: string | null;
          id?: string;
          index_version?: number;
          kind: string;
          mime_type?: string | null;
          page_count?: number | null;
          processed_at?: string | null;
          size_bytes?: number;
          space_id: string;
          stage?: string | null;
          status?: string;
          storage_path?: string | null;
          title: string;
          updated_at?: string;
          url?: string | null;
          user_id: string;
        };
        Update: {
          chunk_count?: number;
          concepts_status?: string;
          created_at?: string;
          error?: string | null;
          id?: string;
          index_version?: number;
          kind?: string;
          mime_type?: string | null;
          page_count?: number | null;
          processed_at?: string | null;
          size_bytes?: number;
          space_id?: string;
          stage?: string | null;
          status?: string;
          storage_path?: string | null;
          title?: string;
          updated_at?: string;
          url?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "sources_space_id_fkey";
            columns: ["space_id"];
            isOneToOne: false;
            referencedRelation: "spaces";
            referencedColumns: ["id"];
          },
        ];
      };
      spaces: {
        Row: {
          archived_at: string | null;
          created_at: string;
          deadline: string | null;
          default_intent: string | null;
          goal: string | null;
          id: string;
          is_general: boolean;
          memory_enabled: boolean;
          title: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          created_at?: string;
          deadline?: string | null;
          default_intent?: string | null;
          goal?: string | null;
          id?: string;
          is_general?: boolean;
          memory_enabled?: boolean;
          title: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          archived_at?: string | null;
          created_at?: string;
          deadline?: string | null;
          default_intent?: string | null;
          goal?: string | null;
          id?: string;
          is_general?: boolean;
          memory_enabled?: boolean;
          title?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      strategy_stats: {
        Row: {
          dimension: string;
          domain: string;
          failures: number;
          option: string;
          successes: number;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          dimension: string;
          domain: string;
          failures?: number;
          option: string;
          successes?: number;
          user_id: string;
        };
        Update: {
          dimension?: string;
          domain?: string;
          failures?: number;
          option?: string;
          successes?: number;
          user_id?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      ai_spend_today: { Args: Record<PropertyKey, never>; Returns: number };
      complete_onboarding: {
        Args: {
          p_assertions?: Json;
          p_companion_name?: string;
          p_deadline?: string;
          p_goal?: string;
          p_space_title?: string;
          p_timezone: string;
        };
        Returns: string;
      };
      match_chunks: {
        Args: { p_k?: number; p_query_embedding: string; p_query_text: string; p_space_id: string };
        Returns: {
          chunk_id: string;
          rrf_score: number;
        }[];
      };
      merge_concepts: { Args: { p_merge: string[]; p_target: string }; Returns: undefined };
      owns_concept: { Args: { p_concept_id: string }; Returns: boolean };
      owns_space: { Args: { p_space_id: string }; Returns: boolean };
      record_ai_usage: {
        Args: {
          p_cached_input_tokens: number;
          p_cost_usd: number;
          p_input_tokens: number;
          p_latency_ms: number;
          p_model: string;
          p_output_tokens: number;
          p_prompt_version: string;
          p_status: string;
          p_task: string;
          p_tier: string;
        };
        Returns: undefined;
      };
      register_source: {
        Args: {
          p_kind: string;
          p_mime_type: string;
          p_size_bytes: number;
          p_source_id: string;
          p_space_id: string;
          p_storage_path: string;
          p_title: string;
        };
        Returns: string;
      };
      reprocess_source: { Args: { p_source_id: string }; Returns: undefined };
      save_companion_message: {
        Args: {
          p_citations: Json;
          p_content: string;
          p_intent: string;
          p_message_id: string;
          p_model: string;
          p_model_tier: string;
          p_prompt_version: string;
          p_retrieval: Json;
          p_segments: Json;
          p_session_id: string;
          p_stance: string;
          p_status: string;
          p_verification: string;
        };
        Returns: undefined;
      };
      source_quota: {
        Args: Record<PropertyKey, never>;
        Returns: {
          bytes_limit: number;
          bytes_used: number;
          file_bytes_limit: number;
          source_count: number;
          source_limit: number;
        }[];
      };
      supersede_last_turn: {
        Args: { p_new_content?: string; p_session_id: string };
        Returns: {
          content: string;
          message_id: string;
        }[];
      };
      update_message_verification: {
        Args: {
          p_citations: Json;
          p_message_id: string;
          p_model?: string;
          p_model_tier?: string;
          p_prompt_version?: string;
          p_retrieval?: Json;
          p_segments: Json;
          p_stance?: string;
          p_verification: string;
        };
        Returns: undefined;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    keyof (DefaultSchema["Tables"] & DefaultSchema["Views"]) | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const;
