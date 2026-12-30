from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [('analytics', '0003_inventorysnapshot')]

    operations = [
        migrations.CreateModel(
            name='InventoryHistory',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('refreshed_at', models.DateTimeField(auto_now=True)),
                ('first', models.DateField(blank=True, null=True)),
                ('payload', models.BinaryField()),
            ],
        ),
    ]
