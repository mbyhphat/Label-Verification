// Generated from the public schema after applying supabase/migrations.
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json | undefined }

export type Database = {
  public: {
    Tables: {
      audit_events: {
        Row: {
          id: number
          dataset_id: string
          sample_id: string | null
          actor_id: string
          action: string
          changes: Json
          created_at: string
        }
        Insert: {
          id?: never
          dataset_id: string
          sample_id?: string | null
          actor_id: string
          action: string
          changes: Json
          created_at?: string
        }
        Update: {
          id?: never
          dataset_id?: string
          sample_id?: string | null
          actor_id?: string
          action?: string
          changes?: Json
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'audit_events_dataset_id_fkey'
            columns: ['dataset_id']
            isOneToOne: false
            referencedRelation: 'datasets'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'audit_events_sample_id_fkey'
            columns: ['sample_id']
            isOneToOne: false
            referencedRelation: 'samples'
            referencedColumns: ['id']
          },
        ]
      }
      datasets: {
        Row: {
          id: string
          project_id: string
          name: string
          created_at: string
          ready_at: string | null
        }
        Insert: {
          id?: string
          project_id: string
          name: string
          created_at?: string
          ready_at?: string | null
        }
        Update: {
          id?: string
          project_id?: string
          name?: string
          created_at?: string
          ready_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'datasets_project_id_fkey'
            columns: ['project_id']
            isOneToOne: false
            referencedRelation: 'projects'
            referencedColumns: ['id']
          },
        ]
      }
      export_batch_items: {
        Row: {
          batch_id: string
          sample_index: number
          sample_id: string
          version: number
        }
        Insert: {
          batch_id: string
          sample_index: number
          sample_id: string
          version: number
        }
        Update: {
          batch_id?: string
          sample_index?: number
          sample_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: 'export_batch_items_batch_id_fkey'
            columns: ['batch_id']
            isOneToOne: false
            referencedRelation: 'export_batches'
            referencedColumns: ['id']
          },
        ]
      }
      export_batches: {
        Row: {
          id: string
          dataset_id: string
          selection: Database['public']['Enums']['export_selection']
          sample_count: number
          created_by: string
          created_at: string
        }
        Insert: {
          id?: string
          dataset_id: string
          selection: Database['public']['Enums']['export_selection']
          sample_count?: number
          created_by: string
          created_at?: string
        }
        Update: {
          id?: string
          dataset_id?: string
          selection?: Database['public']['Enums']['export_selection']
          sample_count?: number
          created_by?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'export_batches_dataset_id_fkey'
            columns: ['dataset_id']
            isOneToOne: false
            referencedRelation: 'datasets'
            referencedColumns: ['id']
          },
        ]
      }
      import_runs: {
        Row: {
          id: string
          dataset_id: string
          project_id: string
          file_sha256: string
          sample_count: number
          next_index: number
          created_by: string
          created_at: string
          completed_at: string | null
        }
        Insert: {
          id?: string
          dataset_id: string
          project_id: string
          file_sha256: string
          sample_count: number
          next_index?: number
          created_by: string
          created_at?: string
          completed_at?: string | null
        }
        Update: {
          id?: string
          dataset_id?: string
          project_id?: string
          file_sha256?: string
          sample_count?: number
          next_index?: number
          created_by?: string
          created_at?: string
          completed_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'import_runs_dataset_id_fkey'
            columns: ['dataset_id']
            isOneToOne: true
            referencedRelation: 'datasets'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'import_runs_project_id_fkey'
            columns: ['project_id']
            isOneToOne: false
            referencedRelation: 'projects'
            referencedColumns: ['id']
          },
        ]
      }
      project_labels: {
        Row: {
          project_id: string
          label: string
        }
        Insert: {
          project_id: string
          label: string
        }
        Update: {
          project_id?: string
          label?: string
        }
        Relationships: [
          {
            foreignKeyName: 'project_labels_project_id_fkey'
            columns: ['project_id']
            isOneToOne: false
            referencedRelation: 'projects'
            referencedColumns: ['id']
          },
        ]
      }
      project_invitations: {
        Row: {
          link_hash: string
          id: string
          project_id: string
          email: string
          role: Database['public']['Enums']['project_role']
          invited_by: string
          expires_at: string
        }
        Insert: {
          link_hash: string
          id?: string
          project_id: string
          email: string
          role: Database['public']['Enums']['project_role']
          invited_by: string
          expires_at?: string
        }
        Update: Partial<Database['public']['Tables']['project_invitations']['Insert']>
        Relationships: [{
          foreignKeyName: 'project_invitations_project_id_fkey'
          columns: ['project_id']
          isOneToOne: false
          referencedRelation: 'projects'
          referencedColumns: ['id']
        }]
      }
      project_member_names: {
        Row: { project_id: string; user_id: string; display_name: string }
        Insert: { project_id: string; user_id: string; display_name: string }
        Update: { project_id?: string; user_id?: string; display_name?: string }
        Relationships: [{
          foreignKeyName: 'project_member_names_project_id_fkey'
          columns: ['project_id']
          isOneToOne: false
          referencedRelation: 'projects'
          referencedColumns: ['id']
        }]
      }
      project_members: {
        Row: {
          project_id: string
          user_id: string
          role: Database['public']['Enums']['project_role']
        }
        Insert: {
          project_id: string
          user_id: string
          role: Database['public']['Enums']['project_role']
        }
        Update: {
          project_id?: string
          user_id?: string
          role?: Database['public']['Enums']['project_role']
        }
        Relationships: [
          {
            foreignKeyName: 'project_members_project_id_fkey'
            columns: ['project_id']
            isOneToOne: false
            referencedRelation: 'projects'
            referencedColumns: ['id']
          },
        ]
      }
      projects: {
        Row: {
          id: string
          name: string
          created_by: string
          created_at: string
          archived_at: string | null
        }
        Insert: {
          id?: string
          name: string
          created_by: string
          created_at?: string
          archived_at?: string | null
        }
        Update: {
          id?: string
          name?: string
          created_by?: string
          created_at?: string
          archived_at?: string | null
        }
        Relationships: []
      }
      samples: {
        Row: {
          id: string
          dataset_id: string
          sample_index: number
          language: string
          original_text: string
          original_annotations: Json
          text: string
          annotations: Json
          review_status: Database['public']['Enums']['review_status']
          version: number
          locked_by: string | null
          locked_until: string | null
          lock_token: string | null
          updated_by: string | null
          updated_at: string
          completed_by: string | null
          completed_at: string | null
          approved_by: string | null
          approved_at: string | null
          deleted_at: string | null
        }
        Insert: {
          id?: string
          dataset_id: string
          sample_index: number
          language: string
          original_text: string
          original_annotations: Json
          text: string
          annotations: Json
          review_status?: Database['public']['Enums']['review_status']
          version?: number
          locked_by?: string | null
          locked_until?: string | null
          lock_token?: string | null
          updated_by?: string | null
          updated_at?: string
          completed_by?: string | null
          completed_at?: string | null
          approved_by?: string | null
          approved_at?: string | null
          deleted_at?: string | null
        }
        Update: {
          id?: string
          dataset_id?: string
          sample_index?: number
          language?: string
          original_text?: string
          original_annotations?: Json
          text?: string
          annotations?: Json
          review_status?: Database['public']['Enums']['review_status']
          version?: number
          locked_by?: string | null
          locked_until?: string | null
          lock_token?: string | null
          updated_by?: string | null
          updated_at?: string
          completed_by?: string | null
          completed_at?: string | null
          approved_by?: string | null
          approved_at?: string | null
          deleted_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'samples_dataset_id_fkey'
            columns: ['dataset_id']
            isOneToOne: false
            referencedRelation: 'datasets'
            referencedColumns: ['id']
          },
        ]
      }
    }
    Views: Record<never, never>
    Functions: {
      create_assignment: {
        Args: {
          p_dataset: string; p_name: string; p_assignee: string
          p_status?: Database['public']['Enums']['review_status']
          p_first?: number; p_last?: number; p_count?: number; p_label?: string
          p_value?: string; p_reviewer?: string; p_include_assigned?: boolean
          p_sample_ids?: string[]
        }
        Returns: string
      }
      list_assignments: {
        Args: { p_project: string }
        Returns: {
          id: string; dataset_id: string; dataset: string; name: string
          assignee: string; created_at: string; total: number; checked: number
        }[]
      }
      list_assignment_samples: {
        Args: { p_assignment: string; p_checked: boolean; p_cursor: number; p_backward: boolean; p_limit: number }
        Returns: Database['public']['Functions']['list_samples']['Returns']
      }
      complete_assignment_sample: {
        Args: {
          p_assignment: string; p_sample_id: string; p_version: number
          p_token?: string; p_text?: string; p_annotations?: Json
        }
        Returns: boolean
      }
      set_project_member_name: {
        Args: { p_project: string; p_user: string; p_name: string }
        Returns: undefined
      }
      create_invite_link: {
        Args: { p_project: string; p_email: string; p_role: Database['public']['Enums']['project_role'] }
        Returns: string
      }
      inspect_invite_link: {
        Args: { p_token: string }
        Returns: {
          email: string
          project_name: string
          role: Database['public']['Enums']['project_role']
          account_exists: boolean
        }[]
      }
      list_project_members: {
        Args: { p_project: string }
        Returns: { user_id: string; role: Database['public']['Enums']['project_role']; email: string | null }[]
      }
      accept_invite_link: {
        Args: { p_token: string }
        Returns: string
      }
      configure_calibration: {
        Args: {
          p_dataset: string; p_name: string; p_instructions: string; p_size: number
          p_labels: string[]; p_indices: number[]; p_members: string[]; p_start: boolean; p_round?: string
          p_blind?: boolean
        }
        Returns: string
      }
      create_calibration_rounds_by_id: {
        Args: {
          p_dataset: string; p_name: string; p_instructions: string
          p_sample_ids: string[]; p_members: string[]; p_start: boolean
          p_members_2?: string[]; p_members_3?: string[]; p_blind?: boolean[]
        }
        Returns: undefined
      }
      calibration_rounds: { Args: { p_project: string }; Returns: Json }
      calibration_items: { Args: { p_round: string }; Returns: Json }
      advance_calibration: { Args: { p_round: string; p_action: string }; Returns: undefined }
      save_calibration: {
        Args: {
          p_round: string; p_index: number; p_annotations: Json; p_version: number
          p_decision?: boolean; p_note?: string; p_text?: string
        }
        Returns: Json
      }
      apply_calibration_decision: {
        Args: { p_round: string; p_index: number; p_version: number }
        Returns: number
      }
      add_project_labels: {
        Args: {
          p_project_id: string
          p_labels: string[]
        }
        Returns: undefined
      }
      begin_dataset_import: {
        Args: {
          p_project_id: string
          p_name: string
          p_sha256: string
          p_count: number
        }
        Returns: Database['public']['Tables']['import_runs']['Row']
      }
      create_export_batch: {
        Args: {
          p_dataset_id: string
          p_selection: Database['public']['Enums']['export_selection']
        }
        Returns: Database['public']['Tables']['export_batches']['Row'] | null
      }
      create_project: {
        Args: {
          p_name: string
        }
        Returns: string
      }
      daily_completions: {
        Args: { p_dataset_id: string; p_timezone: string }
        Returns: { day: string; completed: number }[]
      }
      dataset_statistics: {
        Args: {
          p_dataset_id: string
        }
        Returns: Json
      }
      delete_dataset: {
        Args: { p_dataset_id: string }
        Returns: undefined
      }
      import_sample_batch: {
        Args: {
          p_run_id: string
          p_sha256: string
          p_offset: number
          p_rows: Json
        }
        Returns: Database['public']['Tables']['import_runs']['Row']
      }
      label_values: {
        Args: { p_dataset_id: string; p_label: string; p_search?: string; p_offset?: number; p_limit?: number }
        Returns: { value: string; occurrences: number; samples: number; total_values: number }[]
      }
      list_samples: {
        Args: {
          p_dataset_id: string
          p_status?: Database['public']['Enums']['review_status']
          p_label?: string
          p_search?: string
          p_reviewer?: string
          p_after?: number
          p_limit?: number
        }
        Returns: {
          id: string
          sample_index: number
          preview: string
          language: string
          tag_count: number
          review_status: Database['public']['Enums']['review_status']
          version: number
          updated_by: string | null
          completed_by: string | null
          approved_at: string | null
          locked_by: string | null
          locked_until: string | null
        }[]
      }
      list_id_samples: {
        Args: { p_dataset_id: string; p_ids: string[] }
        Returns: Database['public']['Functions']['list_samples']['Returns']
      }
      list_value_samples: {
        Args: {
          p_dataset_id: string; p_label: string; p_value: string
          p_cursor?: number; p_backward?: boolean; p_limit?: number
        }
        Returns: Database['public']['Functions']['list_samples']['Returns']
      }
      manage_open_sample: {
        Args: { p_sample_id: string; p_token: string; p_version: number; p_action: string }
        Returns: number
      }
      manage_sample: {
        Args: {
          p_sample_id: string
          p_version: number
          p_action: string
        }
        Returns: number
      }
      open_sample: {
        Args: {
          p_dataset_id: string
          p_sample_id?: string
        }
        Returns: Json
      }
      read_export_page: {
        Args: {
          p_batch_id: string
          p_after?: number
          p_limit?: number
        }
        Returns: {
          sample_index: number
          payload: Json
          sample_id: string
          version: number
        }[]
      }
      rename_dataset: {
        Args: { p_dataset_id: string; p_name: string }
        Returns: undefined
      }
      release_sample_lock: {
        Args: {
          p_sample_id: string
          p_token: string
        }
        Returns: undefined
      }
      renew_sample_lock: {
        Args: {
          p_sample_id: string
          p_token: string
        }
        Returns: string
      }
      save_and_reopen_sample: {
        Args: Database['public']['Functions']['save_sample']['Args']
        Returns: Json
      }
      save_sample: {
        Args: {
          p_sample_id: string
          p_token: string
          p_version: number
          p_text: string
          p_annotations: Json
        }
        Returns: Json
      }
      set_project_member: {
        Args: {
          p_project_id: string
          p_user_id: string
          p_role: Database['public']['Enums']['project_role'] | null
        }
        Returns: undefined
      }
    }
    Enums: {
      export_selection: 'all' | 'completed' | 'approved' | 'new_approved' | 'remaining'
      project_role: 'owner' | 'admin' | 'reviewer' | 'viewer'
      review_status: 'pending' | 'completed'
    }
    CompositeTypes: Record<never, never>
  }
}
