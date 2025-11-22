import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { getSupabase } from './supabase.client';

interface GoogleTokens {
  access_token: string;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
  expiry_date?: number;
}

@Injectable()
export class SupabaseService {
  private readonly logger = new Logger(SupabaseService.name);
  private supabase: SupabaseClient;

  constructor(private readonly configService: ConfigService) {
    const supabaseUrl = this.configService.get<string>('SUPABASE_URL');
    const supabaseKey = this.configService.get<string>('SUPABASE_KEY');
    
    this.logger.debug('[SUPABASE] Initializing with config:', { 
      url: supabaseUrl,
      keyExists: !!supabaseKey
    });

    if (!supabaseUrl || !supabaseKey) {
      throw new Error('SUPABASE_URL and SUPABASE_KEY must be provided in environment variables');
    }

    this.supabase = createClient(supabaseUrl, supabaseKey);
    this.logger.debug('[SUPABASE] Client initialized successfully');
  }

  getClient(): SupabaseClient {
    return this.supabase;
  }

  async createOrUpdateUserByEmail(
    email: string,
    name: string,
    tokens: GoogleTokens,
  ): Promise<{ id: string }> {
    try {
      this.logger.debug('[SUPABASE] Creating/updating user:', { email });

      // Check if user exists
      const { data: existingUser, error: searchError } = await this.supabase
        .from('users')
        .select('id')
        .eq('email', email)
        .single();

      if (searchError && searchError.code !== 'PGRST116') {
        this.logger.error('[SUPABASE] Error searching for user:', searchError);
        throw searchError;
      }

      if (existingUser) {
        this.logger.debug('[SUPABASE] Updating existing user:', { id: existingUser.id });
        // Update existing user
        const { data, error } = await this.supabase
          .from('users')
          .update({
            name,
            google_access_token: tokens.access_token,
            google_refresh_token: tokens.refresh_token ?? null,
            google_token_expiry: tokens.expiry_date ? new Date(tokens.expiry_date).toISOString() : null,
          })
          .eq('id', existingUser.id)
          .select('id')
          .single();

        if (error) {
          this.logger.error('[SUPABASE] Error updating user:', error);
          throw error;
        }

        this.logger.debug('[SUPABASE] Updated user:', { id: data.id });
        return { id: data.id };
      } else {
        this.logger.debug('[SUPABASE] Creating new user:', { email });
        // Create new user
        const { data, error } = await this.supabase
          .from('users')
          .insert({
            email,
            name,
            google_access_token: tokens.access_token,
            google_refresh_token: tokens.refresh_token ?? null,
            google_token_expiry: tokens.expiry_date ? new Date(tokens.expiry_date).toISOString() : null,
          })
          .select('id')
          .single();

        if (error) {
          this.logger.error('[SUPABASE] Error creating user:', error);
          throw error;
        }

        this.logger.debug('[SUPABASE] Created new user:', { id: data.id });
        return { id: data.id };
      }
    } catch (error) {
      this.logger.error('[SUPABASE] Error in createOrUpdateUserByEmail:', error);
      throw error;
    }
  }

  async saveMessage(userId: string, role: 'user' | 'assistant', content: string): Promise<void> {
    try {
      this.logger.debug('[SUPABASE] Saving message:', { userId, role });

      const { error } = await this.supabase
        .from('messages')
        .insert({
          user_id: userId,
          role,
          content,
          timestamp: new Date().toISOString(),
        });

      if (error) {
        this.logger.error('[SUPABASE] Error saving message:', error);
        throw error;
      }

      this.logger.debug('[SUPABASE] Message saved successfully');
    } catch (error) {
      this.logger.error('[SUPABASE] Error in saveMessage:', error);
      throw error;
    }
  }

  async getRecentMessages(userId: string, limit = 10): Promise<Array<{ role: string; content: string }>> {
    // DISABLED: No longer fetching past messages for performance
    this.logger.debug('[SUPABASE] Skipping message fetch - past message fetching disabled');
    return [];
  }

  async getUserById(userId: string): Promise<{ name: string; email: string; firstName?: string; lastName?: string } | null> {
    try {
      this.logger.debug('[SUPABASE] Fetching user:', { userId });

      const { data, error } = await this.supabase
        .from('users')
        .select('name, email')
        .eq('id', userId)
        .single();

      if (error) {
        if (error.code === 'PGRST116') {
          this.logger.debug('[SUPABASE] User not found:', { userId });
          return null;
        }
        this.logger.error('[SUPABASE] Error fetching user:', error);
        throw error;
      }

      // Extract firstName and lastName from the name field
      let userData: { name: string; email: string; firstName?: string; lastName?: string } = {
        name: data.name,
        email: data.email
      };

      if (data && data.name) {
        const nameParts = data.name.trim().split(' ');
        userData.firstName = nameParts[0] || '';
        userData.lastName = nameParts.length > 1 ? nameParts[nameParts.length - 1] : '';
      }

      this.logger.debug('[SUPABASE] User fetched successfully:', {
        name: userData.name,
        firstName: userData.firstName,
        lastName: userData.lastName
      });
      return userData;
    } catch (error) {
      this.logger.error('[SUPABASE] Error in getUserById:', error);
      throw error;
    }
  }

  async getUserByEmail(email: string): Promise<{ id: string; name: string; email: string; google_access_token?: string; google_refresh_token?: string; google_token_expiry?: string } | null> {
    try {
      this.logger.debug('[SUPABASE] Fetching user by email:', { email });

      const { data, error } = await this.supabase
        .from('users')
        .select('id, name, email, google_access_token, google_refresh_token, google_token_expiry')
        .eq('email', email)
        .single();

      if (error) {
        if (error.code === 'PGRST116') {
          this.logger.debug('[SUPABASE] User not found by email:', { email });
          return null;
        }
        this.logger.error('[SUPABASE] Error fetching user by email:', error);
        throw error;
      }

      this.logger.debug('[SUPABASE] User fetched successfully by email');
      return data;
    } catch (error) {
      this.logger.error('[SUPABASE] Error in getUserByEmail:', error);
      throw error;
    }
  }

  async createUser(userData: { email: string; name: string; google_access_token: string; google_refresh_token?: string; google_token_expiry?: string }): Promise<{ id: string; name: string; email: string }> {
    try {
      this.logger.debug('[SUPABASE] Creating user:', { email: userData.email });

      const { data, error } = await this.supabase
        .from('users')
        .insert(userData)
        .select('id, name, email')
        .single();

      if (error) {
        this.logger.error('[SUPABASE] Error creating user:', error);
        throw error;
      }

      this.logger.debug('[SUPABASE] User created successfully:', { id: data.id });
      return data;
    } catch (error) {
      this.logger.error('[SUPABASE] Error in createUser:', error);
      throw error;
    }
  }

  async getUserTokens(userId: string): Promise<{ access_token: string; refresh_token?: string; expiry_date?: number } | null> {
    try {
      this.logger.debug('[SUPABASE] Fetching user tokens:', { userId });

      const { data, error } = await this.supabase
        .from('users')
        .select('google_access_token, google_refresh_token, google_token_expiry')
        .eq('id', userId)
        .single();

      if (error) {
        if (error.code === 'PGRST116') {
          this.logger.debug('[SUPABASE] User not found:', { userId });
          return null;
        }
        this.logger.error('[SUPABASE] Error fetching user tokens:', error);
        throw error;
      }

      if (!data?.google_access_token) {
        this.logger.debug('[SUPABASE] No access token found for user:', { userId });
        return null;
      }

      this.logger.debug('[SUPABASE] User tokens fetched successfully');
      
      // Transform to expected format
      return {
        access_token: data.google_access_token,
        refresh_token: data.google_refresh_token || undefined,
        expiry_date: data.google_token_expiry ? new Date(data.google_token_expiry).getTime() : undefined,
      };
    } catch (error) {
      this.logger.error('[SUPABASE] Error in getUserTokens:', error);
      throw error;
    }
  }

  async updateUserTokens(userId: string, tokens: GoogleTokens): Promise<void> {
    try {
      this.logger.debug('[SUPABASE] Updating user tokens:', { userId });

      const { error } = await this.supabase
        .from('users')
        .update({
          google_access_token: tokens.access_token,
          google_refresh_token: tokens.refresh_token ?? null,
          google_token_expiry: tokens.expiry_date ? new Date(tokens.expiry_date).toISOString() : null,
        })
        .eq('id', userId);

      if (error) {
        this.logger.error('[SUPABASE] Error updating user tokens:', error);
        throw error;
      }

      this.logger.debug('[SUPABASE] User tokens updated successfully');
    } catch (error) {
      this.logger.error('[SUPABASE] Error in updateUserTokens:', error);
      throw error;
    }
  }
} 