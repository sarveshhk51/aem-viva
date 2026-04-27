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
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      attempt_questions: {
        Row: {
          ai_feedback: string | null
          ai_score: number | null
          answered_at: string | null
          attempt_id: string
          faculty_remark: string | null
          faculty_score: number | null
          id: string
          is_correct: boolean | null
          order_index: number
          question_id: string
          selected_index: number | null
          shuffled_correct_index: number | null
          shuffled_options: Json | null
          transcript: string | null
        }
        Insert: {
          ai_feedback?: string | null
          ai_score?: number | null
          answered_at?: string | null
          attempt_id: string
          faculty_remark?: string | null
          faculty_score?: number | null
          id?: string
          is_correct?: boolean | null
          order_index: number
          question_id: string
          selected_index?: number | null
          shuffled_correct_index?: number | null
          shuffled_options?: Json | null
          transcript?: string | null
        }
        Update: {
          ai_feedback?: string | null
          ai_score?: number | null
          answered_at?: string | null
          attempt_id?: string
          faculty_remark?: string | null
          faculty_score?: number | null
          id?: string
          is_correct?: boolean | null
          order_index?: number
          question_id?: string
          selected_index?: number | null
          shuffled_correct_index?: number | null
          shuffled_options?: Json | null
          transcript?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "attempt_questions_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "attempts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attempt_questions_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
        ]
      }
      attempt_snapshots: {
        Row: {
          ai_notes: string | null
          ai_verdict: string | null
          attempt_id: string
          created_at: string
          id: string
          storage_path: string
        }
        Insert: {
          ai_notes?: string | null
          ai_verdict?: string | null
          attempt_id: string
          created_at?: string
          id?: string
          storage_path: string
        }
        Update: {
          ai_notes?: string | null
          ai_verdict?: string | null
          attempt_id?: string
          created_at?: string
          id?: string
          storage_path?: string
        }
        Relationships: [
          {
            foreignKeyName: "attempt_snapshots_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      attempts: {
        Row: {
          auto_submit_reason: string | null
          auto_submitted: boolean
          correct_count: number | null
          ends_at: string
          id: string
          multi_person_strikes: number
          phone_strikes: number
          score_pct: number | null
          started_at: string
          status: Database["public"]["Enums"]["attempt_status"]
          student_id: string
          submitted_at: string | null
          test_id: string
          total_questions: number
        }
        Insert: {
          auto_submit_reason?: string | null
          auto_submitted?: boolean
          correct_count?: number | null
          ends_at: string
          id?: string
          multi_person_strikes?: number
          phone_strikes?: number
          score_pct?: number | null
          started_at?: string
          status?: Database["public"]["Enums"]["attempt_status"]
          student_id: string
          submitted_at?: string | null
          test_id: string
          total_questions: number
        }
        Update: {
          auto_submit_reason?: string | null
          auto_submitted?: boolean
          correct_count?: number | null
          ends_at?: string
          id?: string
          multi_person_strikes?: number
          phone_strikes?: number
          score_pct?: number | null
          started_at?: string
          status?: Database["public"]["Enums"]["attempt_status"]
          student_id?: string
          submitted_at?: string | null
          test_id?: string
          total_questions?: number
        }
        Relationships: [
          {
            foreignKeyName: "attempts_test_id_fkey"
            columns: ["test_id"]
            isOneToOne: false
            referencedRelation: "tests"
            referencedColumns: ["id"]
          },
        ]
      }
      classrooms: {
        Row: {
          code: string
          created_at: string
          description: string | null
          faculty_id: string
          id: string
          is_active: boolean
          name: string
          updated_at: string
        }
        Insert: {
          code: string
          created_at?: string
          description?: string | null
          faculty_id: string
          id?: string
          is_active?: boolean
          name: string
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          description?: string | null
          faculty_id?: string
          id?: string
          is_active?: boolean
          name?: string
          updated_at?: string
        }
        Relationships: []
      }
      enrollments: {
        Row: {
          classroom_id: string
          id: string
          joined_at: string
          student_id: string
        }
        Insert: {
          classroom_id: string
          id?: string
          joined_at?: string
          student_id: string
        }
        Update: {
          classroom_id?: string
          id?: string
          joined_at?: string
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "enrollments_classroom_id_fkey"
            columns: ["classroom_id"]
            isOneToOne: false
            referencedRelation: "classrooms"
            referencedColumns: ["id"]
          },
        ]
      }
      faculty_whitelist: {
        Row: {
          created_at: string
          email: string
          id: string
        }
        Insert: {
          created_at?: string
          email: string
          id?: string
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
        }
        Relationships: []
      }
      notifications: {
        Row: {
          body: string | null
          created_at: string
          id: string
          kind: string
          link: string | null
          metadata: Json | null
          read_at: string | null
          title: string
          user_id: string
        }
        Insert: {
          body?: string | null
          created_at?: string
          id?: string
          kind: string
          link?: string | null
          metadata?: Json | null
          read_at?: string | null
          title: string
          user_id: string
        }
        Update: {
          body?: string | null
          created_at?: string
          id?: string
          kind?: string
          link?: string | null
          metadata?: Json | null
          read_at?: string | null
          title?: string
          user_id?: string
        }
        Relationships: []
      }
      proctor_events: {
        Row: {
          attempt_id: string
          confidence: number | null
          created_at: string
          id: string
          kind: string
          person_count: number | null
          phone_count: number | null
          snapshot_path: string | null
        }
        Insert: {
          attempt_id: string
          confidence?: number | null
          created_at?: string
          id?: string
          kind: string
          person_count?: number | null
          phone_count?: number | null
          snapshot_path?: string | null
        }
        Update: {
          attempt_id?: string
          confidence?: number | null
          created_at?: string
          id?: string
          kind?: string
          person_count?: number | null
          phone_count?: number | null
          snapshot_path?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "proctor_events_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          email: string
          full_name: string
          id: string
          updated_at: string
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          email: string
          full_name?: string
          id: string
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          email?: string
          full_name?: string
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      questions: {
        Row: {
          classroom_id: string
          correct_option_index: number | null
          created_at: string
          created_by: string | null
          difficulty: Database["public"]["Enums"]["question_difficulty"]
          display_order: number
          id: string
          max_marks: number
          model_answer: string | null
          options: Json | null
          prompt: string
          source_document_id: string | null
          topic: string | null
          type: Database["public"]["Enums"]["question_type"]
          updated_at: string
        }
        Insert: {
          classroom_id: string
          correct_option_index?: number | null
          created_at?: string
          created_by?: string | null
          difficulty?: Database["public"]["Enums"]["question_difficulty"]
          display_order?: number
          id?: string
          max_marks?: number
          model_answer?: string | null
          options?: Json | null
          prompt: string
          source_document_id?: string | null
          topic?: string | null
          type?: Database["public"]["Enums"]["question_type"]
          updated_at?: string
        }
        Update: {
          classroom_id?: string
          correct_option_index?: number | null
          created_at?: string
          created_by?: string | null
          difficulty?: Database["public"]["Enums"]["question_difficulty"]
          display_order?: number
          id?: string
          max_marks?: number
          model_answer?: string | null
          options?: Json | null
          prompt?: string
          source_document_id?: string | null
          topic?: string | null
          type?: Database["public"]["Enums"]["question_type"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "questions_classroom_id_fkey"
            columns: ["classroom_id"]
            isOneToOne: false
            referencedRelation: "classrooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "questions_source_document_id_fkey"
            columns: ["source_document_id"]
            isOneToOne: false
            referencedRelation: "source_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      resume_requests: {
        Row: {
          attempt_id: string
          created_at: string
          id: string
          reason: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: Database["public"]["Enums"]["resume_status"]
        }
        Insert: {
          attempt_id: string
          created_at?: string
          id?: string
          reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: Database["public"]["Enums"]["resume_status"]
        }
        Update: {
          attempt_id?: string
          created_at?: string
          id?: string
          reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: Database["public"]["Enums"]["resume_status"]
        }
        Relationships: [
          {
            foreignKeyName: "resume_requests_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      source_documents: {
        Row: {
          classroom_id: string
          created_at: string
          error_message: string | null
          file_name: string
          id: string
          mime_type: string | null
          parsed_text: string | null
          status: Database["public"]["Enums"]["doc_status"]
          storage_path: string
          updated_at: string
          uploader_id: string
        }
        Insert: {
          classroom_id: string
          created_at?: string
          error_message?: string | null
          file_name: string
          id?: string
          mime_type?: string | null
          parsed_text?: string | null
          status?: Database["public"]["Enums"]["doc_status"]
          storage_path: string
          updated_at?: string
          uploader_id: string
        }
        Update: {
          classroom_id?: string
          created_at?: string
          error_message?: string | null
          file_name?: string
          id?: string
          mime_type?: string | null
          parsed_text?: string | null
          status?: Database["public"]["Enums"]["doc_status"]
          storage_path?: string
          updated_at?: string
          uploader_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "source_documents_classroom_id_fkey"
            columns: ["classroom_id"]
            isOneToOne: false
            referencedRelation: "classrooms"
            referencedColumns: ["id"]
          },
        ]
      }
      test_queue: {
        Row: {
          id: string
          joined_at: string
          position: number
          status: string
          student_id: string
          test_id: string
        }
        Insert: {
          id?: string
          joined_at?: string
          position: number
          status?: string
          student_id: string
          test_id: string
        }
        Update: {
          id?: string
          joined_at?: string
          position?: number
          status?: string
          student_id?: string
          test_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "test_queue_test_id_fkey"
            columns: ["test_id"]
            isOneToOne: false
            referencedRelation: "tests"
            referencedColumns: ["id"]
          },
        ]
      }
      tests: {
        Row: {
          classroom_id: string
          created_at: string
          description: string | null
          duration_minutes: number
          ends_at: string | null
          id: string
          pool_question_ids: string[]
          proctor_confidence: number
          proctor_fps: number
          proctor_resize: number
          questions_per_student: number
          starts_at: string | null
          status: Database["public"]["Enums"]["test_status"]
          title: string
          total_marks: number | null
          updated_at: string
        }
        Insert: {
          classroom_id: string
          created_at?: string
          description?: string | null
          duration_minutes?: number
          ends_at?: string | null
          id?: string
          pool_question_ids?: string[]
          proctor_confidence?: number
          proctor_fps?: number
          proctor_resize?: number
          questions_per_student?: number
          starts_at?: string | null
          status?: Database["public"]["Enums"]["test_status"]
          title: string
          total_marks?: number | null
          updated_at?: string
        }
        Update: {
          classroom_id?: string
          created_at?: string
          description?: string | null
          duration_minutes?: number
          ends_at?: string | null
          id?: string
          pool_question_ids?: string[]
          proctor_confidence?: number
          proctor_fps?: number
          proctor_resize?: number
          questions_per_student?: number
          starts_at?: string | null
          status?: Database["public"]["Enums"]["test_status"]
          title?: string
          total_marks?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tests_classroom_id_fkey"
            columns: ["classroom_id"]
            isOneToOne: false
            referencedRelation: "classrooms"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      violations: {
        Row: {
          attempt_id: string
          created_at: string
          details: Json | null
          id: string
          type: Database["public"]["Enums"]["violation_type"]
        }
        Insert: {
          attempt_id: string
          created_at?: string
          details?: Json | null
          id?: string
          type: Database["public"]["Enums"]["violation_type"]
        }
        Update: {
          attempt_id?: string
          created_at?: string
          details?: Json | null
          id?: string
          type?: Database["public"]["Enums"]["violation_type"]
        }
        Relationships: [
          {
            foreignKeyName: "violations_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "attempts"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      _pick_random_ids: {
        Args: { _n: number; _pool: string[] }
        Returns: string[]
      }
      bump_proctor_strike: {
        Args: { _attempt_id: string; _kind: string }
        Returns: number
      }
      claim_active_slot: { Args: { _test_id: string }; Returns: boolean }
      cleanup_old_source_documents: { Args: never; Returns: number }
      force_zero_attempt: {
        Args: { _attempt_id: string; _reason: string }
        Returns: undefined
      }
      get_classmate_basic: {
        Args: { _user_id: string }
        Returns: {
          avatar_url: string
          full_name: string
          id: string
        }[]
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_attempt_faculty: {
        Args: { _attempt_id: string; _user_id: string }
        Returns: boolean
      }
      is_classroom_faculty: {
        Args: { _classroom_id: string; _user_id: string }
        Returns: boolean
      }
      is_student_enrolled: {
        Args: { _classroom_id: string; _user_id: string }
        Returns: boolean
      }
      is_test_faculty: {
        Args: { _test_id: string; _user_id: string }
        Returns: boolean
      }
      join_classroom_by_code: { Args: { _code: string }; Returns: string }
      join_test_queue: { Args: { _test_id: string }; Returns: number }
      notify_classroom_students: {
        Args: {
          _body: string
          _classroom_id: string
          _kind: string
          _link: string
          _metadata?: Json
          _title: string
        }
        Returns: number
      }
      release_active_slot: { Args: { _test_id: string }; Returns: undefined }
      request_resume: {
        Args: { _attempt_id: string; _reason: string }
        Returns: string
      }
      review_resume: {
        Args: { _approve: boolean; _request_id: string }
        Returns: undefined
      }
      start_attempt: { Args: { _test_id: string }; Returns: string }
      submit_attempt: { Args: { _attempt_id: string }; Returns: number }
      users_share_classroom: {
        Args: { _a: string; _b: string }
        Returns: boolean
      }
    }
    Enums: {
      app_role: "admin" | "faculty" | "student"
      attempt_status: "in_progress" | "paused" | "submitted" | "locked"
      doc_status: "uploaded" | "parsing" | "parsed" | "failed"
      question_difficulty: "easy" | "medium" | "hard"
      question_type: "mcq" | "descriptive"
      resume_status: "pending" | "approved" | "denied"
      test_status: "draft" | "published" | "closed"
      violation_type: "tab_switch" | "blur" | "fullscreen_exit" | "other"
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "faculty", "student"],
      attempt_status: ["in_progress", "paused", "submitted", "locked"],
      doc_status: ["uploaded", "parsing", "parsed", "failed"],
      question_difficulty: ["easy", "medium", "hard"],
      question_type: ["mcq", "descriptive"],
      resume_status: ["pending", "approved", "denied"],
      test_status: ["draft", "published", "closed"],
      violation_type: ["tab_switch", "blur", "fullscreen_exit", "other"],
    },
  },
} as const
