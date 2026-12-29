#!/bin/sh
# Copies the source (not data or packages) to the folder given.
set -e
tar --exclude=./node_modules --exclude=./data --exclude=./.git --exclude=./.wrangler --exclude=./dist -cf - . | tar -xf - -C "$1"
