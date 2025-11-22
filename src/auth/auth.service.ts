import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { google } from 'googleapis';
import { OAuth2Client } from 'google-auth-library';
import { SupabaseService } from '../supabase/supabase.service';

interface GoogleProfile {
  email: string;
  name: string;
}

interface AuthResult {
  userId: string;
  email: string;
  name: string;
  isNewUser: boolean;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private oauth2Client: OAuth2Client;
  private readonly SCOPES = [
    // Gmail scopes
    'https://www.googleapis.com/auth/gmail.send',
    'https://www.googleapis.com/auth/gmail.modify',
    'https://www.googleapis.com/auth/gmail.readonly',
    'https://www.googleapis.com/auth/userinfo.email',
    'https://www.googleapis.com/auth/userinfo.profile',
  
    // Calendar scopes
    'https://www.googleapis.com/auth/calendar',
    'https://www.googleapis.com/auth/calendar.events',
    'https://www.googleapis.com/auth/calendar.readonly',
    'https://www.googleapis.com/auth/calendar.events.readonly',
    
    // Google Workspace scopes
    'https://www.googleapis.com/auth/documents',
    'https://www.googleapis.com/auth/spreadsheets',
    'https://www.googleapis.com/auth/presentations',
    'https://www.googleapis.com/auth/drive.file',
  ];

  constructor(
    private configService: ConfigService,
    private supabaseService: SupabaseService,
  ) {
    // Validate required environment variables
    const clientId = this.configService.get<string>('GOOGLE_CLIENT_ID');
    const clientSecret = this.configService.get<string>('GOOGLE_CLIENT_SECRET');
    const env = this.configService.get<string>('ENV') || 'DEVELOPMENT';
    const redirectUri = env === 'PRODUCTION' 
      ? "https://alfred-v2-backend.herokuapp.com/auth/callback"
      : "http://localhost:8000/auth/callback";

    this.logger.debug('[GOOGLE] Initializing OAuth client with config:', {
      clientIdExists: !!clientId,
      clientSecretExists: !!clientSecret,
      redirectUri: redirectUri
    });

    if (!clientId || !clientSecret || !redirectUri) {
      const missingVars = [];
      if (!clientId) missingVars.push('GOOGLE_CLIENT_ID');
      if (!clientSecret) missingVars.push('GOOGLE_CLIENT_SECRET');
      if (!redirectUri) missingVars.push('GOOGLE_REDIRECT_URI');
      
      const error = `Missing required environment variables: ${missingVars.join(', ')}`;
      this.logger.error('[GOOGLE] ' + error);
      throw new Error(error);
    }

    this.oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
    this.logger.debug('[GOOGLE] OAuth client initialized successfully');
  }

  getAuthUrl(): string {
    try {
      const url = this.oauth2Client.generateAuthUrl({
        access_type: 'offline',
        scope: this.SCOPES,
        prompt: 'consent', // Force consent screen to ensure we get refresh token
      });

      this.logger.debug('[GOOGLE] Generated login URL with scopes:', { 
        scopes: this.SCOPES,
        urlGenerated: !!url
      });
      return url;
    } catch (error) {
      this.logger.error('[GOOGLE] Failed to generate auth URL:', this.extractErrorMessage(error));
      throw error;
    }
  }

  async handleCallback(code: string): Promise<AuthResult> {
    try {
      this.logger.debug('[GOOGLE] Exchanging code for tokens', {
        codeLength: code?.length,
        codeExists: !!code
      });

      if (!code) {
        throw new Error('No authorization code provided');
      }

      const { tokens } = await this.oauth2Client.getToken(code);
      this.oauth2Client.setCredentials(tokens);

      if (!tokens.access_token) {
        throw new Error('No access token received from Google');
      }

      this.logger.debug('[GOOGLE] Successfully exchanged code for tokens', {
        hasAccessToken: !!tokens.access_token,
        hasRefreshToken: !!tokens.refresh_token,
        expiryDate: tokens.expiry_date,
        tokenType: tokens.token_type
      });

      // Get user profile
      const profile = await this.getUserProfile(tokens.access_token);
      this.logger.debug('[GOOGLE] Successfully fetched user profile', {
        email: profile.email,
        name: profile.name,
      });

      // Create or update user in database
      const authResult = await this.createOrUpdateUser(profile, {
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
      });

      this.logger.debug('[GOOGLE] User authentication completed successfully', {
        userId: authResult.userId,
        isNewUser: authResult.isNewUser
      });

      return authResult;
    } catch (error) {
      this.logger.error('[GOOGLE] Failed to exchange code:', this.extractErrorMessage(error));
      
      // Provide specific error messages for common issues
      const errorMessage = this.extractErrorMessage(error);
      if (errorMessage.includes('invalid_grant')) {
        this.logger.error('[GOOGLE] Possible causes for invalid_grant:', {
          causes: [
            'Authorization code has expired (codes expire in 10 minutes)',
            'Authorization code has already been used',
            'Clock skew between server and Google',
            'Redirect URI mismatch between request and Google Console configuration',
            'Client ID or Client Secret mismatch'
          ]
        });
      }
      
      throw error;
    }
  }

  async createOrUpdateUser(profile: GoogleProfile, tokens: { access_token: string; refresh_token?: string }): Promise<AuthResult> {
    try {
      this.logger.debug('[AUTH] Creating or updating user in database', { email: profile.email });

      // Check if user exists
      const existingUser = await this.supabaseService.getUserByEmail(profile.email);
      
      if (existingUser) {
        // Update existing user's tokens
        this.logger.debug('[AUTH] Updating existing user tokens', { userId: existingUser.id });
        
        const googleTokens = {
          access_token: tokens.access_token,
          refresh_token: tokens.refresh_token || existingUser.google_refresh_token,
          expiry_date: Date.now() + 3600 * 1000, // 1 hour from now
        };

        await this.supabaseService.updateUserTokens(existingUser.id, googleTokens);
        
        return {
          userId: existingUser.id,
          email: existingUser.email,
          name: existingUser.name,
          isNewUser: false,
        };
      } else {
        // Create new user
        this.logger.debug('[AUTH] Creating new user', { email: profile.email });
        
        const newUser = await this.supabaseService.createUser({
          email: profile.email,
          name: profile.name,
          google_access_token: tokens.access_token,
          google_refresh_token: tokens.refresh_token,
          google_token_expiry: new Date(Date.now() + 3600 * 1000).toISOString(), // 1 hour from now
        });

        this.logger.debug('[AUTH] Successfully created new user', { userId: newUser.id });
        
        return {
          userId: newUser.id,
          email: newUser.email,
          name: newUser.name,
          isNewUser: true,
        };
      }
    } catch (error) {
      this.logger.error('[AUTH] Failed to create/update user:', this.extractErrorMessage(error));
      throw error;
    }
  }

  async getUserProfile(accessToken: string): Promise<GoogleProfile> {
    try {
      this.logger.debug('[GOOGLE] Fetching user profile');
      
      // Create a new OAuth2 client instance for this request
      const client = new google.auth.OAuth2(
        this.configService.get<string>('GOOGLE_CLIENT_ID'),
        this.configService.get<string>('GOOGLE_CLIENT_SECRET'),
        this.configService.get<string>('GOOGLE_REDIRECT_URI'),
      );

      // Set credentials
      client.setCredentials({
        access_token: accessToken,
      });

      // Create oauth2 instance
      const oauth2 = google.oauth2({
        version: 'v2',
        auth: client,
      });

      // Get user info
      const { data } = await oauth2.userinfo.get();

      if (!data.email || !data.name) {
        this.logger.error('[GOOGLE] Incomplete user profile data:', {
          hasEmail: !!data.email,
          hasName: !!data.name,
          data: data
        });
        throw new Error('Incomplete user profile data from Google');
      }

      this.logger.debug('[GOOGLE] Successfully fetched user profile', {
        email: data.email,
        name: data.name,
      });

      return {
        email: data.email,
        name: data.name,
      };
    } catch (error) {
      this.logger.error('[GOOGLE] Failed to fetch user profile:', this.extractErrorMessage(error));
      throw error;
    }
  }

  async refreshAccessToken(refreshToken: string): Promise<string> {
    try {
      this.logger.debug('[GOOGLE] Refreshing access token');
      
      this.oauth2Client.setCredentials({
        refresh_token: refreshToken,
      });

      const { credentials } = await this.oauth2Client.refreshAccessToken();
      
      this.logger.debug('[GOOGLE] Successfully refreshed access token');
      return credentials.access_token;
    } catch (error) {
      this.logger.error('[GOOGLE] Failed to refresh access token:', this.extractErrorMessage(error));
      throw error;
    }
  }

  getOAuth2Client(): OAuth2Client {
    return this.oauth2Client;
  }

  // Create authenticated client with user tokens
  getAuthenticatedClient(tokens: { access_token: string; refresh_token?: string }): OAuth2Client {
    const client = new google.auth.OAuth2(
      this.configService.get<string>('GOOGLE_CLIENT_ID'),
      this.configService.get<string>('GOOGLE_CLIENT_SECRET'),
      this.configService.get<string>('GOOGLE_REDIRECT_URI'),
    );
    
    client.setCredentials(tokens);
    return client;
  }

  private extractErrorMessage(error: any): string {
    if (error instanceof Error) {
      return error.message;
    }
    if (typeof error === 'string') {
      return error;
    }
    if (error?.response?.data) {
      return JSON.stringify(error.response.data);
    }
    return 'Unknown error occurred';
  }
} 