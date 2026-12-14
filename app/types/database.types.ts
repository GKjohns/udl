export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      app_errors: {
        Row: {
          corpus_id: string | null
          count: number
          env: string | null
          fingerprint: string
          first_seen: string
          id: string
          last_seen: string
          message: string | null
          route: string | null
          source: string
          stack_sample: string | null
        }
        ComputedFields: never
        Insert: {
          corpus_id?: string | null
          count?: number
          env?: string | null
          fingerprint: string
          first_seen?: string
          id?: string
          last_seen?: string
          message?: string | null
          route?: string | null
          source: string
          stack_sample?: string | null
        }
        Update: {
          corpus_id?: string | null
          count?: number
          env?: string | null
          fingerprint?: string
          first_seen?: string
          id?: string
          last_seen?: string
          message?: string | null
          route?: string | null
          source?: string
          stack_sample?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "app_errors_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "corpora"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "app_errors_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "findings_cost"
            referencedColumns: ["corpus_id"]
          },
        ]
      }
      calibration_labels: {
        Row: {
          column_id: string
          corpus_id: string
          created_at: string
          draw: number
          label: boolean | null
          p: number | null
          unit_id: number
          weight: number
        }
        ComputedFields: never
        Insert: {
          column_id: string
          corpus_id: string
          created_at?: string
          draw?: number
          label?: boolean | null
          p?: number | null
          unit_id: number
          weight?: number
        }
        Update: {
          column_id?: string
          corpus_id?: string
          created_at?: string
          draw?: number
          label?: boolean | null
          p?: number | null
          unit_id?: number
          weight?: number
        }
        Relationships: [
          {
            foreignKeyName: "calibration_labels_column_id_fkey"
            columns: ["column_id"]
            isOneToOne: false
            referencedRelation: "columns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calibration_labels_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "corpora"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calibration_labels_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "findings_cost"
            referencedColumns: ["corpus_id"]
          },
        ]
      }
      chats: {
        Row: {
          corpus_id: string
          created_at: string
          id: string
          messages: NonNullable<Json>
          owner_id: string
          title: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          corpus_id: string
          created_at?: string
          id?: string
          messages?: NonNullable<Json>
          owner_id: string
          title?: string | null
          updated_at?: string
        }
        Update: {
          corpus_id?: string
          created_at?: string
          id?: string
          messages?: NonNullable<Json>
          owner_id?: string
          title?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "chats_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "corpora"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chats_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "findings_cost"
            referencedColumns: ["corpus_id"]
          },
        ]
      }
      columns: {
        Row: {
          answer_type: string
          built_at: string | null
          calibration_n: number | null
          corpus_id: string
          cost_usd: number
          coverage_units: number
          created_at: string
          id: string
          model: string | null
          model_version: string | null
          name: string
          options: Json | null
          origin: string
          precision: number | null
          question: string
          question_hash: string | null
          recall: number | null
          status: string
          threshold: number | null
          unit_kind: string
        }
        ComputedFields: never
        Insert: {
          answer_type?: string
          built_at?: string | null
          calibration_n?: number | null
          corpus_id: string
          cost_usd?: number
          coverage_units?: number
          created_at?: string
          id?: string
          model?: string | null
          model_version?: string | null
          name: string
          options?: Json | null
          origin?: string
          precision?: number | null
          question: string
          question_hash?: string | null
          recall?: number | null
          status?: string
          threshold?: number | null
          unit_kind: string
        }
        Update: {
          answer_type?: string
          built_at?: string | null
          calibration_n?: number | null
          corpus_id?: string
          cost_usd?: number
          coverage_units?: number
          created_at?: string
          id?: string
          model?: string | null
          model_version?: string | null
          name?: string
          options?: Json | null
          origin?: string
          precision?: number | null
          question?: string
          question_hash?: string | null
          recall?: number | null
          status?: string
          threshold?: number | null
          unit_kind?: string
        }
        Relationships: [
          {
            foreignKeyName: "columns_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "corpora"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "columns_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "findings_cost"
            referencedColumns: ["corpus_id"]
          },
        ]
      }
      corpora: {
        Row: {
          auto_run_usd: number
          budget_usd: number
          created_at: string
          id: string
          name: string
          next_unit_id: number
          owner_id: string
          profile: Json | null
          profile_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          auto_run_usd?: number
          budget_usd?: number
          created_at?: string
          id?: string
          name: string
          next_unit_id?: number
          owner_id: string
          profile?: Json | null
          profile_at?: string | null
          status?: string
        }
        Update: {
          auto_run_usd?: number
          budget_usd?: number
          created_at?: string
          id?: string
          name?: string
          next_unit_id?: number
          owner_id?: string
          profile?: Json | null
          profile_at?: string | null
          status?: string
        }
        Relationships: []
      }
      finding_citations: {
        Row: {
          corpus_id: string
          finding_id: string
          id: string
          note: string | null
          quote: string | null
          unit_id: number
        }
        ComputedFields: never
        Insert: {
          corpus_id: string
          finding_id: string
          id?: string
          note?: string | null
          quote?: string | null
          unit_id: number
        }
        Update: {
          corpus_id?: string
          finding_id?: string
          id?: string
          note?: string | null
          quote?: string | null
          unit_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "finding_citations_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "corpora"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finding_citations_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "findings_cost"
            referencedColumns: ["corpus_id"]
          },
          {
            foreignKeyName: "finding_citations_finding_id_fkey"
            columns: ["finding_id"]
            isOneToOne: false
            referencedRelation: "findings"
            referencedColumns: ["id"]
          },
        ]
      }
      findings: {
        Row: {
          body: string | null
          chat_id: string | null
          confidence: number | null
          corpus_id: string
          created_at: string
          id: string
          op_ids: string[]
          origin: string
          owner_id: string | null
          promoted_at: string | null
          promoted_by: string | null
          status: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          body?: string | null
          chat_id?: string | null
          confidence?: number | null
          corpus_id: string
          created_at?: string
          id?: string
          op_ids?: string[]
          origin?: string
          owner_id?: string | null
          promoted_at?: string | null
          promoted_by?: string | null
          status?: string
          title: string
          updated_at?: string
        }
        Update: {
          body?: string | null
          chat_id?: string | null
          confidence?: number | null
          corpus_id?: string
          created_at?: string
          id?: string
          op_ids?: string[]
          origin?: string
          owner_id?: string | null
          promoted_at?: string | null
          promoted_by?: string | null
          status?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "findings_chat_id_fkey"
            columns: ["chat_id"]
            isOneToOne: false
            referencedRelation: "chats"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "findings_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "corpora"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "findings_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "findings_cost"
            referencedColumns: ["corpus_id"]
          },
        ]
      }
      lake_files: {
        Row: {
          bytes: number
          column_id: string | null
          corpus_id: string
          created_at: string
          dataset: string
          id: string
          max_unit: number | null
          min_unit: number | null
          path: string
          rows: number
          source_id: string | null
        }
        ComputedFields: never
        Insert: {
          bytes?: number
          column_id?: string | null
          corpus_id: string
          created_at?: string
          dataset: string
          id?: string
          max_unit?: number | null
          min_unit?: number | null
          path: string
          rows?: number
          source_id?: string | null
        }
        Update: {
          bytes?: number
          column_id?: string | null
          corpus_id?: string
          created_at?: string
          dataset?: string
          id?: string
          max_unit?: number | null
          min_unit?: number | null
          path?: string
          rows?: number
          source_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lake_files_column_id_fkey"
            columns: ["column_id"]
            isOneToOne: false
            referencedRelation: "columns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lake_files_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "corpora"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lake_files_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "findings_cost"
            referencedColumns: ["corpus_id"]
          },
          {
            foreignKeyName: "lake_files_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "sources"
            referencedColumns: ["id"]
          },
        ]
      }
      ops: {
        Row: {
          actor: string | null
          actor_kind: string
          approved_at: string | null
          args: NonNullable<Json>
          audit: Json | null
          bytes_scanned: number
          cache_hit: boolean
          cache_read_tokens: number
          chat_id: string | null
          corpus_id: string
          cost_usd: number
          created_at: string
          duration_ms: number | null
          error: string | null
          est_cost_usd: number
          est_units_out: number | null
          finished_at: string | null
          id: string
          input_tokens: number
          message_id: string | null
          model: string | null
          model_version: string | null
          needs_approval: boolean
          op: string
          output_tokens: number
          parent_op_id: string | null
          result_set_id: string | null
          rung: number | null
          saved_usd: number
          seq: number | null
          status: string
          sweep_id: string | null
          tool_call_id: string | null
          unit_kind: string | null
          units_in: number | null
          units_out: number | null
        }
        ComputedFields: never
        Insert: {
          actor?: string | null
          actor_kind: string
          approved_at?: string | null
          args?: NonNullable<Json>
          audit?: Json | null
          bytes_scanned?: number
          cache_hit?: boolean
          cache_read_tokens?: number
          chat_id?: string | null
          corpus_id: string
          cost_usd?: number
          created_at?: string
          duration_ms?: number | null
          error?: string | null
          est_cost_usd?: number
          est_units_out?: number | null
          finished_at?: string | null
          id?: string
          input_tokens?: number
          message_id?: string | null
          model?: string | null
          model_version?: string | null
          needs_approval?: boolean
          op: string
          output_tokens?: number
          parent_op_id?: string | null
          result_set_id?: string | null
          rung?: number | null
          saved_usd?: number
          seq?: number | null
          status?: string
          sweep_id?: string | null
          tool_call_id?: string | null
          unit_kind?: string | null
          units_in?: number | null
          units_out?: number | null
        }
        Update: {
          actor?: string | null
          actor_kind?: string
          approved_at?: string | null
          args?: NonNullable<Json>
          audit?: Json | null
          bytes_scanned?: number
          cache_hit?: boolean
          cache_read_tokens?: number
          chat_id?: string | null
          corpus_id?: string
          cost_usd?: number
          created_at?: string
          duration_ms?: number | null
          error?: string | null
          est_cost_usd?: number
          est_units_out?: number | null
          finished_at?: string | null
          id?: string
          input_tokens?: number
          message_id?: string | null
          model?: string | null
          model_version?: string | null
          needs_approval?: boolean
          op?: string
          output_tokens?: number
          parent_op_id?: string | null
          result_set_id?: string | null
          rung?: number | null
          saved_usd?: number
          seq?: number | null
          status?: string
          sweep_id?: string | null
          tool_call_id?: string | null
          unit_kind?: string | null
          units_in?: number | null
          units_out?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "ops_chat_id_fkey"
            columns: ["chat_id"]
            isOneToOne: false
            referencedRelation: "chats"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ops_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "corpora"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ops_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "findings_cost"
            referencedColumns: ["corpus_id"]
          },
          {
            foreignKeyName: "ops_parent_op_id_fkey"
            columns: ["parent_op_id"]
            isOneToOne: false
            referencedRelation: "ops"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ops_result_set_id_fkey"
            columns: ["result_set_id"]
            isOneToOne: false
            referencedRelation: "sets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ops_sweep_id_fkey"
            columns: ["sweep_id"]
            isOneToOne: false
            referencedRelation: "sweeps"
            referencedColumns: ["id"]
          },
        ]
      }
      sets: {
        Row: {
          corpus_id: string
          created_at: string
          defining_op_id: string | null
          id: string
          name: string | null
          path: string
          unit_kind: string
          units: number
        }
        ComputedFields: never
        Insert: {
          corpus_id: string
          created_at?: string
          defining_op_id?: string | null
          id?: string
          name?: string | null
          path: string
          unit_kind: string
          units?: number
        }
        Update: {
          corpus_id?: string
          created_at?: string
          defining_op_id?: string | null
          id?: string
          name?: string | null
          path?: string
          unit_kind?: string
          units?: number
        }
        Relationships: [
          {
            foreignKeyName: "sets_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "corpora"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sets_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "findings_cost"
            referencedColumns: ["corpus_id"]
          },
        ]
      }
      sources: {
        Row: {
          bytes: number
          corpus_id: string
          created_at: string
          documents: number
          error: string | null
          id: string
          kind: string
          mapping: Json | null
          name: string
          needs_ocr: number
          progress: number
          raw_path: string
          status: string
          unit_id_end: number | null
          unit_id_start: number | null
          units: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          bytes?: number
          corpus_id: string
          created_at?: string
          documents?: number
          error?: string | null
          id?: string
          kind: string
          mapping?: Json | null
          name: string
          needs_ocr?: number
          progress?: number
          raw_path: string
          status?: string
          unit_id_end?: number | null
          unit_id_start?: number | null
          units?: number
          updated_at?: string
        }
        Update: {
          bytes?: number
          corpus_id?: string
          created_at?: string
          documents?: number
          error?: string | null
          id?: string
          kind?: string
          mapping?: Json | null
          name?: string
          needs_ocr?: number
          progress?: number
          raw_path?: string
          status?: string
          unit_id_end?: number | null
          unit_id_start?: number | null
          units?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sources_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "corpora"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sources_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "findings_cost"
            referencedColumns: ["corpus_id"]
          },
        ]
      }
      sweep_chunks: {
        Row: {
          attempts: number
          chunk_no: number
          corpus_id: string
          cost_usd: number
          failed_units: number
          finished_at: string | null
          first_row: number
          input_tokens: number
          last_error: string | null
          last_row: number
          staging_path: string | null
          started_at: string | null
          status: string
          sweep_id: string
          throttle_count: number
          units: number
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          chunk_no: number
          corpus_id: string
          cost_usd?: number
          failed_units?: number
          finished_at?: string | null
          first_row: number
          input_tokens?: number
          last_error?: string | null
          last_row: number
          staging_path?: string | null
          started_at?: string | null
          status?: string
          sweep_id: string
          throttle_count?: number
          units?: number
        }
        Update: {
          attempts?: number
          chunk_no?: number
          corpus_id?: string
          cost_usd?: number
          failed_units?: number
          finished_at?: string | null
          first_row?: number
          input_tokens?: number
          last_error?: string | null
          last_row?: number
          staging_path?: string | null
          started_at?: string | null
          status?: string
          sweep_id?: string
          throttle_count?: number
          units?: number
        }
        Relationships: [
          {
            foreignKeyName: "sweep_chunks_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "corpora"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sweep_chunks_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "findings_cost"
            referencedColumns: ["corpus_id"]
          },
          {
            foreignKeyName: "sweep_chunks_sweep_id_fkey"
            columns: ["sweep_id"]
            isOneToOne: false
            referencedRelation: "sweeps"
            referencedColumns: ["id"]
          },
        ]
      }
      sweeps: {
        Row: {
          chunk_size: number
          chunks_total: number
          column_ids: string[]
          corpus_id: string
          created_at: string
          created_by: string | null
          error: string | null
          est_cost_usd: number
          finished_at: string | null
          id: string
          mean_tokens: number | null
          observed_rps: number | null
          op_id: string | null
          started_at: string | null
          status: string
          target_set_id: string | null
          targets_path: string | null
          throttle_count: number
          unit_kind: string
          units_total: number
        }
        ComputedFields: never
        Insert: {
          chunk_size?: number
          chunks_total?: number
          column_ids?: string[]
          corpus_id: string
          created_at?: string
          created_by?: string | null
          error?: string | null
          est_cost_usd?: number
          finished_at?: string | null
          id?: string
          mean_tokens?: number | null
          observed_rps?: number | null
          op_id?: string | null
          started_at?: string | null
          status?: string
          target_set_id?: string | null
          targets_path?: string | null
          throttle_count?: number
          unit_kind: string
          units_total?: number
        }
        Update: {
          chunk_size?: number
          chunks_total?: number
          column_ids?: string[]
          corpus_id?: string
          created_at?: string
          created_by?: string | null
          error?: string | null
          est_cost_usd?: number
          finished_at?: string | null
          id?: string
          mean_tokens?: number | null
          observed_rps?: number | null
          op_id?: string | null
          started_at?: string | null
          status?: string
          target_set_id?: string | null
          targets_path?: string | null
          throttle_count?: number
          unit_kind?: string
          units_total?: number
        }
        Relationships: [
          {
            foreignKeyName: "sweeps_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "corpora"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sweeps_corpus_id_fkey"
            columns: ["corpus_id"]
            isOneToOne: false
            referencedRelation: "findings_cost"
            referencedColumns: ["corpus_id"]
          },
          {
            foreignKeyName: "sweeps_op_id_fkey"
            columns: ["op_id"]
            isOneToOne: false
            referencedRelation: "ops"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sweeps_target_set_id_fkey"
            columns: ["target_set_id"]
            isOneToOne: false
            referencedRelation: "sets"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      findings_cost: {
        Row: {
          corpus_id: string | null
          corroborated: number | null
          spend_usd: number | null
          usd_per_finding: number | null
        }
        ComputedFields: never
        Insert: {
          corpus_id?: string | null
          corroborated?: never
          spend_usd?: never
          usd_per_finding?: never
        }
        Update: {
          corpus_id?: string | null
          corroborated?: never
          spend_usd?: never
          usd_per_finding?: never
        }
        Relationships: []
      }
    }
    Functions: {
      allocate_unit_ids: {
        Args: { p_corpus: string; p_n: number }
        Returns: number
      }
      record_app_error: {
        Args: {
          p_corpus_id?: string
          p_env?: string
          p_fingerprint: string
          p_message?: string
          p_route?: string
          p_source?: string
          p_stack?: string
        }
        Returns: string
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
