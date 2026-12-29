package com.rk.dashboard.repository;

import org.jooq.DSLContext;
import org.jooq.SQLDialect;
import org.jooq.impl.DSL;
import org.jooq.tools.jdbc.MockConnection;
import org.jooq.tools.jdbc.MockResult;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

import static org.junit.jupiter.api.Assertions.*;

/** Shape of the rank-pool SQL (captured with jOOQ's mock JDBC; no database). */
class RankPoolSqlTest {

    private static List<String> capture(boolean first) {
        return capture(first, null);
    }

    private static List<String> capture(boolean first, String programCode) {
        List<String> sql = new ArrayList<>();
        DSLContext dsl = DSL.using(new MockConnection(ctx -> {
            sql.add(ctx.sql().toLowerCase(Locale.ROOT));
            return new MockResult[] { new MockResult(0, DSL.using(SQLDialect.POSTGRES).newResult()) };
        }), SQLDialect.POSTGRES);
        ExamRepository.RankPool pool = new ExamRepository(dsl).findRankPool(7, "u1", first, programCode);
        assertTrue(pool.attempts().isEmpty());
        assertTrue(pool.sections().isEmpty());
        return sql;
    }

    @Test
    void twoQueriesPickOneAttemptPerOtherStudent() {
        List<String> first = capture(true);
        assertEquals(2, first.size());   // no per-student queries
        for (String q : first) {
            assertTrue(q.contains("min(\"public\".\"user_attempts\".\"id\")") || q.contains("min(\"user_attempts\".\"id\")"), q);
            assertTrue(q.contains("group by"), q);
            assertTrue(q.contains("<> ?"), q);   // the reporting student is excluded
        }
        assertTrue(first.get(1).contains("filter (where"), first.get(1));
        assertTrue(first.get(1).contains("join"), first.get(1));

        List<String> latest = capture(false);
        assertTrue(latest.stream().allMatch(q -> q.contains("max(") && !q.contains("min(")), latest.toString());
    }

    @Test
    void programPoolKeepsRegisteredStudentsLeavesOutTestersAndUsesRosterNames() {
        List<String> program = capture(true, "ITCA");
        assertEquals(2, program.size());
        for (String q : program) {
            assertTrue(q.contains("program_registrations"), q);
            assertTrue(q.contains("program_testers") && q.contains("not exists"), q);
        }
        assertTrue(program.get(0).contains("program_students"), program.get(0));   // names for the top 10

        List<String> open = capture(false, null);
        assertTrue(open.stream().noneMatch(q -> q.contains("program_testers")), open.toString());
        assertTrue(open.get(0).contains("\"users\""), open.get(0));                  // account names
    }
}
