import { Component, inject, signal } from '@angular/core';
import { FormField, FormRoot, form, minLength, required } from '@angular/forms/signals';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import { StudyPlansAuthService } from '../../core/auth/study-plans-auth.service';
import { RecaptchaService } from '../../core/security/recaptcha.service';
import { AuthLayoutComponent } from '../../layouts/auth-layout/auth-layout.component';
import { UiAlertComponent, type AlertTone } from '../../shared/ui/alert/ui-alert.component';
import { UiButtonComponent } from '../../shared/ui/button/ui-button.component';
import { UiFieldComponent } from '../../shared/ui/field/ui-field.component';

@Component({
  selector: 'app-login',
  imports: [FormField, FormRoot, RouterLink, AuthLayoutComponent, UiAlertComponent, UiButtonComponent, UiFieldComponent],
  templateUrl: './login.page.html',
})
export class LoginPage {
  private readonly auth = inject(StudyPlansAuthService);
  private readonly recaptcha = inject(RecaptchaService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly credentials = signal({ username: '', password: '' });
  readonly loginForm = form(this.credentials, (path) => {
    required(path.username, { message: 'Ingresa tu usuario.' });
    required(path.password, { message: 'Ingresa tu contraseña.' });
    minLength(path.password, 8, { message: 'La contraseña debe tener al menos 8 caracteres.' });
  });
  readonly totpCode = signal('');
  readonly needsCode = signal(this.route.snapshot.queryParamMap.get('google') === 'totp');
  readonly enrollment = signal<{ token: string; secret: string; qr: string } | null>(null);
  readonly enrollCode = signal('');
  readonly submitting = signal(false);
  readonly notice = signal<{ readonly text: string; readonly tone: AlertTone } | null>(
    this.route.snapshot.queryParamMap.get('password') === 'changed'
      ? { text: 'Contraseña actualizada. Ingresa de nuevo con la nueva contraseña y el código de autenticación.', tone: 'success' }
      : googleNotice(this.route.snapshot.queryParamMap.get('google')),
  );

  async submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    this.loginForm().markAsTouched();
    if (this.loginForm().invalid()) { this.notice.set({ text: 'Revisa los datos marcados.', tone: 'warning' }); return; }
    this.submitting.set(true);
    this.notice.set(null);
    try {
      const token = await this.auth.login(this.credentials().username.trim(), this.credentials().password, await this.recaptcha.executeLogin(), this.totpCode().trim() || undefined);
      if (token) {
        const setup = await this.auth.beginEnrollment(token);
        this.enrollment.set({ token, secret: setup.secret, qr: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(setup.qrSvg)}` });
        return;
      }
      await this.router.navigateByUrl(this.auth.user()?.mustChangePassword ? '/cambiar-contrasena' : '/');
    } catch (error) {
      const text = error instanceof Error ? error.message : 'No pudimos iniciar sesión.';
      if (text.toLowerCase().includes('código')) this.needsCode.set(true);
      this.notice.set({ text, tone: 'error' });
    } finally { this.submitting.set(false); }
  }

  async confirmEnrollment(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const current = this.enrollment();
    if (!current || !/^\d{6}$/.test(this.enrollCode().trim())) { this.notice.set({ text: 'Ingresa el código de 6 dígitos.', tone: 'warning' }); return; }
    this.submitting.set(true);
    this.notice.set(null);
    try {
      await this.auth.finishEnrollment(current.token, this.enrollCode().trim());
      await this.router.navigateByUrl(this.auth.user()?.mustChangePassword ? '/cambiar-contrasena' : '/');
    } catch (error) {
      this.notice.set({ text: error instanceof Error ? error.message : 'No se pudo activar la autenticación.', tone: 'error' });
    } finally { this.submitting.set(false); }
  }

  continueWithGoogle(): void {
    window.location.assign('/api/v1/auth/google?application=study-plans');
  }
}

const googleNotice = (value: string | null): { readonly text: string; readonly tone: AlertTone } | null => {
  if (value === 'totp') return { text: 'Esta cuenta usa autenticación de dos pasos. Ingresa con tu contraseña y el código de la aplicación.', tone: 'warning' };
  if (value === 'enroll') return { text: 'Debes activar la autenticación de dos pasos. Ingresa con tu usuario y contraseña.', tone: 'warning' };
  if (value === 'denied' || value === 'failed' || value === 'unknown' || value === 'unverified' || value === 'unconfigured') {
    return { text: 'No se pudo continuar con Google.', tone: 'error' };
  }
  return null;
};
