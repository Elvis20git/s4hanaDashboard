from django.urls import path

from . import views
from .production import views as production_views
from .inventory import views as inventory_views
from .transit import views as transit_views
from .aging import views as aging_views
from .auth import admin_views, views as auth_views

urlpatterns = [
    # ---- authentication
    path('api/auth/login', auth_views.login),
    path('api/auth/logout', auth_views.logout),
    path('api/auth/me', auth_views.me),
    path('api/auth/change-password', auth_views.change_password),
    path('api/auth/forgot-password', auth_views.forgot_password),
    path('api/auth/reset-password', auth_views.reset_password),
    # ---- administration (SUPERUSER only)
    path('api/admin/users', admin_views.users),
    path('api/admin/users/<str:user_id>', admin_views.user_detail),
    path('api/admin/users/<str:user_id>/activate', admin_views.user_activate),
    path('api/admin/users/<str:user_id>/force-password-change', admin_views.user_force_password_change),
    path('api/admin/users/<str:user_id>/reset-password', admin_views.user_reset_password),
    # ---- data
    path('api/status', views.status),
    path('api/connection-test', views.connection_test),
    path('api/data', views.data),
    path('api/lines', views.lines),
    path('api/validation', views.validation),
    path('api/batch/<str:batch_id>', views.batch),
    path('api/order/<str:order_id>', views.order),
    path('api/refresh', views.refresh),
    path('api/periods', views.periods),
    path('api/periods/<str:period>/reload', views.period_reload),
    path('api/periods/<str:period>/status', views.period_status_set),
    path('api/production/data', production_views.data),
    path('api/production/order/<str:order_id>', production_views.order),
    path('api/production/periods', production_views.periods),
    path('api/production/report.xlsx', production_views.report_xlsx),
    path('api/production/breakdown/ytd', production_views.breakdown_ytd),
    path('api/production/breakdown/month/<str:ym>', production_views.breakdown_month),
    path('api/production/breakdown/order/<str:order_id>', production_views.breakdown_order),
    path('api/production/breakdown/order/<str:order_id>/cost-details', production_views.breakdown_cost_details),
    path('api/inventory/data', inventory_views.data),
    path('api/inventory/transit', inventory_views.transit_view),
    path('api/transit/data', transit_views.data),
    path('api/aging/data', aging_views.data),
    path('api/aging/entry', aging_views.entry),
    path('api/aging/gl-reconciliation', aging_views.gl_reconciliation),
    path('api/aging/export.xlsx', aging_views.export_xlsx),
    path('api/aging/refresh', aging_views.refresh),
    path('api/inventory/batch', inventory_views.batch_view),
    path('api/spreadsheet/load', views.spreadsheet_load),
    path('api/load-history', views.load_history),
    path('api/chat', views.chat),
    path('api/export/validation.csv', views.export_validation_csv),
]
