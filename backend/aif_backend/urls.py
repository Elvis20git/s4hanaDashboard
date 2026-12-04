from django.conf import settings
from django.http import FileResponse
from django.urls import include, path
from django.views.static import serve


def _spa(request, **_):
    if request.path.startswith('/api/'):
        from django.http import JsonResponse
        return JsonResponse({'error': 'Not found.', 'path': request.path}, status=404)
    return FileResponse(open(settings.FRONTEND_DIR / 'index.html', 'rb'), content_type='text/html')


_dist = settings.FRONTEND_DIR

urlpatterns = [
    path('', include('analytics.urls')),
    path('assets/<path:path>', serve, {'document_root': _dist / 'assets'}),
    path('favicon.png', serve, {'document_root': _dist, 'path': 'favicon.png'}),
    path('chat-icon.gif', serve, {'document_root': _dist, 'path': 'chat-icon.gif'}),
    path('<path:path>', _spa),
    path('', _spa),
]
