"""Offline checks for preserving server-managed configuration/credentials."""
import tempfile
import unittest
from pathlib import Path
from ftp_site import cmd_upload


class FakeFTP:
    def __init__(self):
        self.uploads = []
        self.directories = []

    def mkd(self, path):
        self.directories.append(path)

    def storbinary(self, command, handle, blocksize):
        self.uploads.append(command)


class UploadChecks(unittest.TestCase):
    def test_private_data_and_server_settings_are_never_uploaded(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for relative in ["School.API.dll", "appsettings.json", "appsettings.Production.json",
                             "web.config", "sbs-employee-firebase-admin.json", "other-service-account.json",
                             "App_Data/key.json", "nested/app_DATA/key.json", "nested/public.txt"]:
                path = root / relative
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("fixture", encoding="utf-8")
            ftp = FakeFTP()
            self.assertEqual(cmd_upload(ftp, root), 0)
            self.assertEqual(set(ftp.uploads), {"STOR School.API.dll", "STOR nested/public.txt"})
            self.assertFalse(any("app_data" in path.lower() for path in ftp.directories))


if __name__ == "__main__":
    unittest.main()
