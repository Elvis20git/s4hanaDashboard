#!/usr/bin/env python
"""Django management entry point for the AIF Analytics API."""
import os
import sys


def main():
    # an embeddable Python (with a ._pth file) does not put the script's folder on the path by itself
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'aif_backend.settings')
    from django.core.management import execute_from_command_line
    execute_from_command_line(sys.argv)


if __name__ == '__main__':
    main()
