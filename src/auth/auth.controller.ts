import { Controller, Get, Query, Res, Logger, BadRequestException } from '@nestjs/common';
import { Response } from 'express';
import { AuthService } from './auth.service';
import { v4 as uuidv4 } from 'uuid';

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(private readonly authService: AuthService) {}

  @Get('login')
  async login(@Res() res: Response): Promise<void> {
    try {
      const uuid = uuidv4();
      const loginUrl = this.authService.getAuthUrl();
      this.logger.debug('[AUTH] Redirecting to Google login:', { uuid });
      res.redirect(loginUrl);
    } catch (error) {
      this.logger.error('[AUTH] Login error:', error);
      res.redirect('/auth/error?message=' + encodeURIComponent('Failed to initiate login'));
    }
  }

  @Get('callback')
  async callback(
    @Query('code') code: string,
    @Res() res: Response,
  ): Promise<void> {
    try {
      this.logger.debug('[AUTH] Received callback with code');
      
      if (!code) {
        throw new Error('No authorization code provided');
      }

      // Exchange code for tokens and create/update user
      const authResult = await this.authService.handleCallback(code);
      this.logger.debug('[AUTH] Authentication successful:', { 
        userId: authResult.userId, 
        email: authResult.email,
        isNewUser: authResult.isNewUser 
      });

      // Redirect to frontend with user ID (more secure than email)
      const frontendUrl = `${process.env.ENVIRONMENT === 'DEV' 
      ? (process.env.DEV_ORIGIN || 'http://localhost:8080')
      : (process.env.PROD_ORIGIN || 'http://localhost:3000')}/?userId=${encodeURIComponent(authResult.userId)}&email=${encodeURIComponent(authResult.email)}`;
      this.logger.debug('[AUTH] Redirecting to frontend:', { frontendUrl });
      res.redirect(frontendUrl);
    } catch (error) {
      this.logger.error('[AUTH] Callback error:', error);
      res.redirect('/auth/error?message=' + encodeURIComponent('Authentication failed'));
    }
  }

  @Get('error')
  error(@Query('message') message: string): string {
    this.logger.error('[AUTH] Error page accessed:', { message });
    return `
      <html>
        <head>
          <title>Authentication Error</title>
          <style>
            body {
              font-family: Arial, sans-serif;
              display: flex;
              justify-content: center;
              align-items: center;
              height: 100vh;
              margin: 0;
              background-color: #f5f5f5;
            }
            .container {
              text-align: center;
              padding: 2rem;
              background-color: white;
              border-radius: 8px;
              box-shadow: 0 2px 4px rgba(0,0,0,0.1);
            }
            h1 { color: #f44336; }
            .error { 
              color: #666;
              margin: 1rem 0;
            }
            .retry {
              margin-top: 2rem;
            }
            .retry a {
              color: #2196f3;
              text-decoration: none;
              padding: 0.5rem 1rem;
              border: 1px solid #2196f3;
              border-radius: 4px;
            }
            .retry a:hover {
              background-color: #2196f3;
              color: white;
            }
          </style>
        </head>
        <body>
          <div class="container">
            <h1>❌ Authentication Error</h1>
            <p class="error">${message}</p>
            <p>Please try again or contact support if the problem persists.</p>
            <div class="retry">
              <a href="/auth/login">Try Again</a>
            </div>
          </div>
        </body>
      </html>
    `;
  }
} 