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
    PostgrestVersion: "14.1"
  }
  public: {
    Tables: {
      activation_codes: {
        Row: {
          code: string
          created_at: string
          id: string
          is_used: boolean
          plan: string
          used_at: string | null
          used_by_user_id: string | null
        }
        Insert: {
          code: string
          created_at?: string
          id?: string
          is_used?: boolean
          plan?: string
          used_at?: string | null
          used_by_user_id?: string | null
        }
        Update: {
          code?: string
          created_at?: string
          id?: string
          is_used?: boolean
          plan?: string
          used_at?: string | null
          used_by_user_id?: string | null
        }
        Relationships: []
      }
      child_badges: {
        Row: {
          badge_key: string
          child_id: string
          earned_at: string
          id: string
        }
        Insert: {
          badge_key: string
          child_id: string
          earned_at?: string
          id?: string
        }
        Update: {
          badge_key?: string
          child_id?: string
          earned_at?: string
          id?: string
        }
        Relationships: []
      }
      child_stats: {
        Row: {
          child_id: string
          current_points: number
          daily_penalties: number
          id: string
          streak_days: number
          total_points_earned: number
          updated_at: string
          wallet_balance: number
        }
        Insert: {
          child_id: string
          current_points?: number
          daily_penalties?: number
          id?: string
          streak_days?: number
          total_points_earned?: number
          updated_at?: string
          wallet_balance?: number
        }
        Update: {
          child_id?: string
          current_points?: number
          daily_penalties?: number
          id?: string
          streak_days?: number
          total_points_earned?: number
          updated_at?: string
          wallet_balance?: number
        }
        Relationships: []
      }
      device_tokens: {
        Row: {
          created_at: string
          id: string
          last_seen_at: string
          platform: string
          push_token: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          last_seen_at?: string
          platform: string
          push_token: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          last_seen_at?: string
          platform?: string
          push_token?: string
          user_id?: string
        }
        Relationships: []
      }
      families: {
        Row: {
          created_at: string
          id: string
          invite_code: string
          name: string
          plan: string
          stripe_payment_id: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          invite_code?: string
          name: string
          plan?: string
          stripe_payment_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          invite_code?: string
          name?: string
          plan?: string
          stripe_payment_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      family_settings: {
        Row: {
          auto_validate_after_midnight: boolean
          currency: string
          family_id: string
          history_retention_days: number
          id: string
          notifications_retention_days: number
          parent_alert_delay_minutes: number
          penalty_threshold_per_day: number
          photo_retention_days: number
          points_to_money_rate: number
          streak_bonus_percent: number
          timezone: string
          tts_delay_minutes: number
          updated_at: string
          vacation_mode: boolean
        }
        Insert: {
          auto_validate_after_midnight?: boolean
          currency?: string
          family_id: string
          history_retention_days?: number
          id?: string
          notifications_retention_days?: number
          parent_alert_delay_minutes?: number
          penalty_threshold_per_day?: number
          photo_retention_days?: number
          points_to_money_rate?: number
          streak_bonus_percent?: number
          timezone?: string
          tts_delay_minutes?: number
          updated_at?: string
          vacation_mode?: boolean
        }
        Update: {
          auto_validate_after_midnight?: boolean
          currency?: string
          family_id?: string
          history_retention_days?: number
          id?: string
          notifications_retention_days?: number
          parent_alert_delay_minutes?: number
          penalty_threshold_per_day?: number
          photo_retention_days?: number
          points_to_money_rate?: number
          streak_bonus_percent?: number
          timezone?: string
          tts_delay_minutes?: number
          updated_at?: string
          vacation_mode?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "family_settings_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: true
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      house_rules: {
        Row: {
          created_at: string
          description: string | null
          family_id: string
          icon: string | null
          id: string
          is_active: boolean
          label: string
          points_penalty: number
          wallet_penalty: number
        }
        Insert: {
          created_at?: string
          description?: string | null
          family_id: string
          icon?: string | null
          id?: string
          is_active?: boolean
          label: string
          points_penalty?: number
          wallet_penalty?: number
        }
        Update: {
          created_at?: string
          description?: string | null
          family_id?: string
          icon?: string | null
          id?: string
          is_active?: boolean
          label?: string
          points_penalty?: number
          wallet_penalty?: number
        }
        Relationships: [
          {
            foreignKeyName: "house_rules_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      manual_adjustments: {
        Row: {
          child_id: string
          created_at: string
          family_id: string
          id: string
          parent_id: string
          points_amount: number | null
          reason: string
          type: Database["public"]["Enums"]["adjustment_type"]
          wallet_amount: number | null
        }
        Insert: {
          child_id: string
          created_at?: string
          family_id: string
          id?: string
          parent_id: string
          points_amount?: number | null
          reason: string
          type: Database["public"]["Enums"]["adjustment_type"]
          wallet_amount?: number | null
        }
        Update: {
          child_id?: string
          created_at?: string
          family_id?: string
          id?: string
          parent_id?: string
          points_amount?: number | null
          reason?: string
          type?: Database["public"]["Enums"]["adjustment_type"]
          wallet_amount?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "manual_adjustments_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "manual_adjustments_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manual_adjustments_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string
          created_at: string
          id: string
          is_read: boolean
          metadata: Json | null
          title: string
          type: string
          user_id: string
        }
        Insert: {
          body: string
          created_at?: string
          id?: string
          is_read?: boolean
          metadata?: Json | null
          title: string
          type?: string
          user_id: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          is_read?: boolean
          metadata?: Json | null
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: []
      }
      penalties_log: {
        Row: {
          child_id: string
          comment: string | null
          created_at: string
          custom_title: string | null
          family_id: string
          id: string
          logged_by_parent_id: string | null
          points_amount: number | null
          rule_id: string | null
          wallet_amount: number | null
        }
        Insert: {
          child_id: string
          comment?: string | null
          created_at?: string
          custom_title?: string | null
          family_id: string
          id?: string
          logged_by_parent_id?: string | null
          points_amount?: number | null
          rule_id?: string | null
          wallet_amount?: number | null
        }
        Update: {
          child_id?: string
          comment?: string | null
          created_at?: string
          custom_title?: string | null
          family_id?: string
          id?: string
          logged_by_parent_id?: string | null
          points_amount?: number | null
          rule_id?: string | null
          wallet_amount?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "penalties_log_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "penalties_log_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "house_rules"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          family_id: string | null
          id: string
          is_active: boolean
          locale: string | null
          name: string
          pin_code_hash: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          family_id?: string | null
          id?: string
          is_active?: boolean
          locale?: string | null
          name: string
          pin_code_hash?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          family_id?: string | null
          id?: string
          is_active?: boolean
          locale?: string | null
          name?: string
          pin_code_hash?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      quotes: {
        Row: {
          author: string | null
          category: string | null
          id: string
          is_active: boolean
          language: string
          text: string
        }
        Insert: {
          author?: string | null
          category?: string | null
          id?: string
          is_active?: boolean
          language?: string
          text: string
        }
        Update: {
          author?: string | null
          category?: string | null
          id?: string
          is_active?: boolean
          language?: string
          text?: string
        }
        Relationships: []
      }
      reward_redemptions: {
        Row: {
          approved_by_parent_id: string | null
          child_id: string
          created_at: string
          id: string
          reward_id: string
          status: Database["public"]["Enums"]["redemption_status"]
          updated_at: string
        }
        Insert: {
          approved_by_parent_id?: string | null
          child_id: string
          created_at?: string
          id?: string
          reward_id: string
          status?: Database["public"]["Enums"]["redemption_status"]
          updated_at?: string
        }
        Update: {
          approved_by_parent_id?: string | null
          child_id?: string
          created_at?: string
          id?: string
          reward_id?: string
          status?: Database["public"]["Enums"]["redemption_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "reward_redemptions_reward_id_fkey"
            columns: ["reward_id"]
            isOneToOne: false
            referencedRelation: "rewards"
            referencedColumns: ["id"]
          },
        ]
      }
      rewards: {
        Row: {
          cost_money: number | null
          cost_points: number
          created_at: string
          description: string | null
          family_id: string
          icon: string | null
          id: string
          is_active: boolean
          title: string
          updated_at: string
        }
        Insert: {
          cost_money?: number | null
          cost_points: number
          created_at?: string
          description?: string | null
          family_id: string
          icon?: string | null
          id?: string
          is_active?: boolean
          title: string
          updated_at?: string
        }
        Update: {
          cost_money?: number | null
          cost_points?: number
          created_at?: string
          description?: string | null
          family_id?: string
          icon?: string | null
          id?: string
          is_active?: boolean
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "rewards_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      savings_goals: {
        Row: {
          child_id: string
          completed_at: string | null
          created_at: string
          family_id: string
          icon: string | null
          id: string
          is_completed: boolean
          target_amount: number
          title: string
          updated_at: string
        }
        Insert: {
          child_id: string
          completed_at?: string | null
          created_at?: string
          family_id: string
          icon?: string | null
          id?: string
          is_completed?: boolean
          target_amount?: number
          title: string
          updated_at?: string
        }
        Update: {
          child_id?: string
          completed_at?: string | null
          created_at?: string
          family_id?: string
          icon?: string | null
          id?: string
          is_completed?: boolean
          target_amount?: number
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "savings_goals_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      task_evidence_photos: {
        Row: {
          deleted_at: string | null
          expires_at: string | null
          id: string
          mime_type: string
          storage_key: string
          task_instance_id: string
          uploaded_at: string
          uploaded_by_user_id: string | null
        }
        Insert: {
          deleted_at?: string | null
          expires_at?: string | null
          id?: string
          mime_type?: string
          storage_key: string
          task_instance_id: string
          uploaded_at?: string
          uploaded_by_user_id?: string | null
        }
        Update: {
          deleted_at?: string | null
          expires_at?: string | null
          id?: string
          mime_type?: string
          storage_key?: string
          task_instance_id?: string
          uploaded_at?: string
          uploaded_by_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "task_evidence_photos_task_instance_id_fkey"
            columns: ["task_instance_id"]
            isOneToOne: false
            referencedRelation: "task_instances"
            referencedColumns: ["id"]
          },
        ]
      }
      task_instances: {
        Row: {
          assigned_to_user_id: string | null
          completed_at: string | null
          created_at: string
          display_order: number
          due_at: string
          family_id: string
          id: string
          scheduled_for_date: string
          status: Database["public"]["Enums"]["task_status"]
          task_template_id: string
          updated_at: string
          validated_at: string | null
          validated_by_user_id: string | null
        }
        Insert: {
          assigned_to_user_id?: string | null
          completed_at?: string | null
          created_at?: string
          display_order?: number
          due_at: string
          family_id: string
          id?: string
          scheduled_for_date: string
          status?: Database["public"]["Enums"]["task_status"]
          task_template_id: string
          updated_at?: string
          validated_at?: string | null
          validated_by_user_id?: string | null
        }
        Update: {
          assigned_to_user_id?: string | null
          completed_at?: string | null
          created_at?: string
          display_order?: number
          due_at?: string
          family_id?: string
          id?: string
          scheduled_for_date?: string
          status?: Database["public"]["Enums"]["task_status"]
          task_template_id?: string
          updated_at?: string
          validated_at?: string | null
          validated_by_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "task_instances_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_instances_task_template_id_fkey"
            columns: ["task_template_id"]
            isOneToOne: false
            referencedRelation: "task_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      task_templates: {
        Row: {
          assigned_to_user_id: string | null
          auto_validate_after_midnight: boolean | null
          bg_color: string | null
          child_bg_color: string | null
          created_at: string
          created_by_user_id: string | null
          description: string | null
          disabled_during_vacation: boolean
          display_order: number
          due_time: string
          family_id: string
          icon: string | null
          id: string
          is_active: boolean
          is_obligatory: boolean
          overdue_penalty_enabled: boolean
          overdue_penalty_points: number
          points_reward: number
          recurrence_config: Json | null
          recurrence_type: Database["public"]["Enums"]["recurrence_type"]
          requires_photo: boolean
          routine_tag: string | null
          title: string
          updated_at: string
        }
        Insert: {
          assigned_to_user_id?: string | null
          auto_validate_after_midnight?: boolean | null
          bg_color?: string | null
          child_bg_color?: string | null
          created_at?: string
          created_by_user_id?: string | null
          description?: string | null
          disabled_during_vacation?: boolean
          display_order?: number
          due_time: string
          family_id: string
          icon?: string | null
          id?: string
          is_active?: boolean
          is_obligatory?: boolean
          overdue_penalty_enabled?: boolean
          overdue_penalty_points?: number
          points_reward?: number
          recurrence_config?: Json | null
          recurrence_type?: Database["public"]["Enums"]["recurrence_type"]
          requires_photo?: boolean
          routine_tag?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          assigned_to_user_id?: string | null
          auto_validate_after_midnight?: boolean | null
          bg_color?: string | null
          child_bg_color?: string | null
          created_at?: string
          created_by_user_id?: string | null
          description?: string | null
          disabled_during_vacation?: boolean
          display_order?: number
          due_time?: string
          family_id?: string
          icon?: string | null
          id?: string
          is_active?: boolean
          is_obligatory?: boolean
          overdue_penalty_enabled?: boolean
          overdue_penalty_points?: number
          points_reward?: number
          recurrence_config?: Json | null
          recurrence_type?: Database["public"]["Enums"]["recurrence_type"]
          requires_photo?: boolean
          routine_tag?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_templates_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      activate_child_mode: {
        Args: { _child_user_id: string }
        Returns: undefined
      }
      activate_vacation_mode: {
        Args: { _family_id: string }
        Returns: undefined
      }
      attach_child_to_family: {
        Args: { _family_id: string; _user_id: string }
        Returns: undefined
      }
      auto_validate_pending_tasks: { Args: never; Returns: number }
      calculate_child_streak: { Args: { child_uuid: string }; Returns: number }
      create_family_and_join: { Args: { _name: string }; Returns: string }
      deactivate_vacation_mode: {
        Args: { _family_id: string }
        Returns: undefined
      }
      generate_daily_task_instances: {
        Args: { _family_id: string }
        Returns: undefined
      }
      get_active_child_mode: { Args: never; Returns: string | null }
      get_child_login_email: {
        Args: { _child_name: string; _invite_code: string }
        Returns: string
      }
      get_family_pins: {
        Args: never
        Returns: {
          has_pin: boolean
          user_id: string
        }[]
      }
      get_user_family_id: { Args: { _user_id: string }; Returns: string }
      has_parent_pin: { Args: never; Returns: boolean }
      has_recent_parent_pin: { Args: { _user_id?: string }; Returns: boolean }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      join_family_with_code: { Args: { _code: string }; Returns: Json }
      join_family_by_invite_code: {
        Args: { _code: string }
        Returns: {
          joined_family_id: string
          joined_family_name: string
        }[]
      }
      regenerate_family_invite_code: { Args: never; Returns: string }
      revoke_child_mode: { Args: never; Returns: undefined }
      revoke_parent_pin_proof: { Args: never; Returns: undefined }
      set_my_locale: { Args: { _locale: string }; Returns: undefined }
      set_parent_pin: {
        Args: { _new: string; _old: string | null }
        Returns: string
      }
      verify_parent_pin: {
        Args: { _pin: string; _target_user_id?: string }
        Returns: {
          locked_until: string | null
          remaining_attempts: number
          valid: boolean
        }[]
      }
      lookup_family_by_invite_code: {
        Args: { _code: string }
        Returns: {
          id: string
          name: string
          plan: string
        }[]
      }
      marquer_tache_non_faite: {
        Args: { _task_instance_id: string }
        Returns: boolean
      }
      update_all_streaks: { Args: never; Returns: undefined }
      update_child_task_color: {
        Args: { p_color: string; p_task_template_id: string }
        Returns: undefined
      }
    }
    Enums: {
      adjustment_type:
        | "add_points"
        | "add_money"
        | "remove_points"
        | "remove_money"
      app_role: "parent" | "child"
      recurrence_type: "daily" | "weekly" | "weekdays" | "weekends" | "custom"
      redemption_status: "requested" | "approved" | "rejected" | "delivered"
      task_status:
        | "pending"
        | "done"
        | "late"
        | "awaiting_validation"
        | "validated"
        | "rejected"
        | "skipped"
        | "not_done"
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
      adjustment_type: [
        "add_points",
        "add_money",
        "remove_points",
        "remove_money",
      ],
      app_role: ["parent", "child"],
      recurrence_type: ["daily", "weekly", "weekdays", "weekends", "custom"],
      redemption_status: ["requested", "approved", "rejected", "delivered"],
      task_status: [
        "pending",
        "done",
        "late",
        "awaiting_validation",
        "validated",
        "rejected",
        "skipped",
        "not_done",
      ],
    },
  },
} as const
