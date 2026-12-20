package com.rk.dashboard.model;

import java.util.List;

/** Outcome of a roster upload. skippedRows are 1-based Excel row numbers. */
public record RosterImportResult(
    int rowsRead,
    int uniqueStudents,
    int saved,
    List<Integer> skippedRows,
    List<String> unusualRollNumbers,
    int rosterSize
) {}
